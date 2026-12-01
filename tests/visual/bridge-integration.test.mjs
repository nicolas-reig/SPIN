import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {rm, appendFile} from 'node:fs/promises';
import {phpGet} from './transport.mjs';
import {syntheticInstallation} from '../fixtures/synthetic-installation.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const python=process.env.PYTHON||'python3';
const php=process.env.PHP||'php';
function command(...args){return JSON.parse(execFileSync(python,[path.join(here,'fixture.py'),...args],{encoding:'utf8',maxBuffer:32*1024*1024}));}

test('Unchanged production PHP bridge returns real fixture snapshot and GLB bytes',async()=>{
  const installation=process.env.VISUAL_TEST_SOURCE ? null : await syntheticInstallation();
  const app=path.resolve(process.env.VISUAL_TEST_SOURCE||installation.app);
  const data=path.resolve(process.env.VISUAL_TEST_DATA||installation?.root||path.dirname(app));
  let staged;
  try {
    staged=command('stage','--source',app,'--data',data,'--profile','matrix','--php',php);
    const response=await phpGet(path.join(staged.root,'WebApp'),'',php);
    assert.equal(response.status,200);
    const snapshot=JSON.parse(response.body.toString());
    assert(snapshot.floors.length>=staged.fixture.floors.length);
    for(const floor of staged.fixture.floors)assert(snapshot.floors.some(item=>item.id===floor.id));
    for(const record of staged.fixture.exhibits) {
      const exhibit=snapshot.exhibits.find(exhibit=>exhibit.id===record.id);
      assert(exhibit,'Generated status fixture exists');
      assert.equal(exhibit.status,record.status);
      assert.equal(exhibit.floorId,record.floor_id);
      assert.equal(exhibit.models.length,record.models);
      assert.equal(exhibit.notes.length,1);
      assert.equal(exhibit.links.length,1);
    }
    const floorAsset=snapshot.assets.find(asset=>asset.kind==='floor');
    assert(floorAsset,'Production Store exposed floor GLB');
    const url=new URL(floorAsset.url,'http://review.test/');
    const model=await phpGet(path.join(staged.root,'WebApp'),url.search.slice(1),php);
    assert.equal(model.status,200);
    assert.equal(model.contentType,'model/gltf-binary');
    assert.equal(model.body.subarray(0,4).toString(),'glTF');
    for(const generated of [...staged.fixture.floors.map(floor=>floor.model_id),...staged.fixture.hardware.map(model=>model.id)]){
      const asset=snapshot.assets.find(item=>item.id===generated);
      assert(asset,'Production Store exposes generated asset '+generated);
      const request=new URL(asset.url,'http://review.test/');
      const result=await phpGet(path.join(staged.root,'WebApp'),request.search.slice(1),php);
      assert.equal(result.status,200);assert.equal(result.contentType,'model/gltf-binary');
      const manifest=staged.staged.assets.files.find(file=>file.path===generated);
      assert.equal(createHash('sha256').update(result.body).digest('hex'),manifest.sha256,'CLI bridge preserves exact generated GLB bytes');
    }
    const bad=await phpGet(path.join(staged.root,'WebApp'),'action=asset&kind=floor&id=not-a-valid-asset',php);
    assert(bad.status>=400,'Actual PHP error status preserved');
    assert(JSON.parse(bad.body.toString()).error);
    const after=command('fingerprint','--source',app,'--data',data);
    for(const key of ['code','assets','exhibits'])assert.equal(after[key].sha256,staged.original[key].sha256);
  } finally {
    if(staged)await rm(staged.root,{recursive:true,force:true});
    await installation?.cleanup();
  }
});

test('unchanged snapshots and current model versions return bodyless 304 responses', async () => {
  const installation = await syntheticInstallation();
  try {
    const get = (query, etag) => phpGet(installation.app, query, php, etag);
    const initial = await get('');
    const snapshot = JSON.parse(initial.body);
    const tag = `"${snapshot.datasetKey}:${snapshot.revision}"`;
    const unchanged = await get('', tag);
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.body.length, 0);

    const exhibit = snapshot.exhibits.find(record => record.notes.length);
    await appendFile(path.join(installation.root, 'Exponate', exhibit.id, 'Notizen', exhibit.notes[0].file), '\nExternal edit');
    const changed = await get('', tag);
    assert.equal(changed.status, 200);
    assert.notEqual(JSON.parse(changed.body).revision, snapshot.revision);

    const asset = snapshot.assets.find(record => record.kind === 'hardware');
    const url = new URL(asset.url, 'http://localhost');
    const version = url.searchParams.get('v');
    assert.match(version, /^[a-f0-9]{64}$/);
    const model = await get(url.search.slice(1), `"${version}"`);
    assert.equal(model.status, 304);
    assert.equal(model.body.length, 0);
    url.searchParams.set('v', 'obsolete');
    const stale = await get(url.search.slice(1), `"${version}"`);
    assert.equal(stale.status, 200);
    assert.equal(stale.contentType, 'model/gltf-binary');
  } finally { await installation.cleanup(); }
});
