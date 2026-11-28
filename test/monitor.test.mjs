import test from 'node:test';import assert from 'node:assert/strict';import {parseProperties} from '../monitor.mjs';
test('systemd properties preserve embedded equals and empty fields',()=>{assert.deepEqual(parseProperties('ActiveState=active\nResult=\nDescription=a=b\n'),{ActiveState:'active',Result:'',Description:'a=b'});});
