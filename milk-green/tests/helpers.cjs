const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function loadRenderer(name, globals = {}, stubs = {}) {
  const ctx = vm.createContext({ console, URL, URLSearchParams, structuredClone, AbortController, TextEncoder, Date, performance,
    setTimeout(){}, clearTimeout(){}, setInterval(){}, clearInterval(){}, queueMicrotask, window: {}, document: {},
    CustomEvent: class { constructor(type, args){ this.type = type; Object.assign(this, args) } }, ...globals });
  const files = new Map();
  function get(file) {
    file = path.basename(file);
    if (!files.has(file)) {
      const stub = stubs[file];
      const src = () => fs.readFileSync(path.join(__dirname, '../src/renderer/js',file),'utf8');
      files.set(file, stub
        ? new vm.SyntheticModule(Object.keys(stub), function(){ for (const [k,v] of Object.entries(stub)) this.setExport(k,v) }, {context:ctx,identifier:file})
        : new vm.SourceTextModule(src(), {identifier:file, context:ctx}));
    }
    return files.get(file);
  }
  const entry = get(name);
  await entry.link(get);
  await entry.evaluate();
  return {entry:entry.namespace, modules:Object.fromEntries([...files].map(([file,m])=>[file,m.namespace])),ctx};
}
module.exports = { loadRenderer };
