// src/smart/smartCubeModelMemory.js
//
// Remembers which Cube Model tag each smart cube is (settings.smartCubeModels),
// so connecting a cube can offer to switch the tag to it. A cube is known by
// its MAC where the driver found one (the same on every browser), else its
// Bluetooth name, else the browser's own device id. The entry is written under
// every key the cube has, so a later connect that only learns some of them
// (a MoYu cube whose MAC isn't known yet) still finds it.

export function smartCubeKeys(info) {
  const keys = [];
  const mac = String(info?.mac || "").trim().toUpperCase();
  const name = String(info?.name || "").trim();
  const id = String(info?.id || "").trim();
  if (mac) keys.push(`mac:${mac}`);
  if (name) keys.push(`name:${name}`);
  if (id) keys.push(`id:${id}`);
  return keys;
}

export function findSmartCubeModel(models, info) {
  const map = models && typeof models === "object" ? models : {};
  for (const key of smartCubeKeys(info)) {
    const model = String(map[key]?.model || "").trim();
    if (model) return model;
  }
  return "";
}

export function rememberSmartCubeModel(models, info, model) {
  const value = String(model || "").trim();
  const keys = smartCubeKeys(info);
  const next = { ...(models && typeof models === "object" ? models : {}) };
  if (!keys.length) return next;
  for (const key of keys) {
    if (value) {
      next[key] = { model: value, name: info?.name || null, updatedAt: new Date().toISOString() };
    } else {
      delete next[key];
    }
  }
  return next;
}
