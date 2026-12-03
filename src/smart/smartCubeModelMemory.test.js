import { findSmartCubeModel, rememberSmartCubeModel, smartCubeKeys } from "./smartCubeModelMemory";

describe("smartCubeModelMemory", () => {
  test("keys prefer MAC, then name, then id", () => {
    expect(smartCubeKeys({ mac: "ab:cd", name: "GAN12ui_1A2B", id: "xyz" })).toEqual([
      "mac:AB:CD",
      "name:GAN12ui_1A2B",
      "id:xyz",
    ]);
    expect(smartCubeKeys({})).toEqual([]);
  });

  test("remembers under every key, found by any of them", () => {
    const models = rememberSmartCubeModel({}, { mac: "AB:CD", name: "WCU_MY32_1234" }, "MoYu V10 AI");
    expect(findSmartCubeModel(models, { name: "WCU_MY32_1234" })).toBe("MoYu V10 AI");
    expect(findSmartCubeModel(models, { mac: "ab:cd" })).toBe("MoYu V10 AI");
    expect(findSmartCubeModel(models, { name: "other" })).toBe("");
  });

  test("re-remembering replaces the model", () => {
    const info = { name: "GAN12ui_1A2B" };
    let models = rememberSmartCubeModel({}, info, "GAN 12");
    models = rememberSmartCubeModel(models, info, "GAN 12 UI Maglev");
    expect(findSmartCubeModel(models, info)).toBe("GAN 12 UI Maglev");
  });

  test("a cube with no identity is not remembered", () => {
    expect(rememberSmartCubeModel({ a: 1 }, {}, "X")).toEqual({ a: 1 });
  });
});
