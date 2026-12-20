import test from 'node:test';import assert from 'node:assert/strict';import {parseProperties,pushMemoryPoint} from '../monitor.mjs';
test('systemd properties preserve embedded equals and empty fields',()=>{assert.deepEqual(parseProperties('ActiveState=active\nResult=\nDescription=a=b\n'),{ActiveState:'active',Result:'',Description:'a=b'});});
test('memory points are bucketed per minute instead of sliding forever',()=>{
  const points=[];
  const base=Date.UTC(2026,11,20,13,0,0);
  pushMemoryPoint(points,base+1000,300);
  pushMemoryPoint(points,base+59000,305);
  assert.equal(points.length,1,'same minute updates the value in place');
  assert.deepEqual(points[0],[base,305],'bucket timestamp must not drift');
  pushMemoryPoint(points,base+61000,310);
  pushMemoryPoint(points,base+121000,309);
  assert.equal(points.length,3);
  assert.deepEqual(points.map(p=>p[0]),[base,base+60000,base+120000]);
});
test('memory points are capped and drop the oldest',()=>{
  const points=[];
  const base=Date.UTC(2026,11,20,13,0,0);
  for(let i=0;i<5;i++)pushMemoryPoint(points,base+i*60000,i,3);
  assert.equal(points.length,3);
  assert.deepEqual(points.map(p=>p[1]),[2,3,4]);
});
