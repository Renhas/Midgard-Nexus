import { describe, expect, it } from "vitest";
import {
  progressValueLabel,
  progressSuffix,
  progressCh,
  clampProgress,
  parseProgressDraft,
  resolveWorkProgressMeta,
} from "@vor/artworks/pure/progress";

describe("progressValueLabel", () => {
  it("returns integer as string", () => {
    expect(progressValueLabel(5)).toBe("5");
  });
  it("rounds to one decimal", () => {
    expect(progressValueLabel(5.25)).toBe("5.3");
    expect(progressValueLabel(5.14)).toBe("5.1");
  });
  it("handles null/undefined as 0", () => {
    expect(progressValueLabel(null)).toBe("0");
    expect(progressValueLabel(undefined)).toBe("0");
  });
});

describe("progressSuffix", () => {
  it("includes max and unit when max provided", () => {
    expect(progressSuffix(100, "стр")).toBe("/100 стр");
  });
  it("returns unit when max is null", () => {
    expect(progressSuffix(null, "стр")).toBe("стр");
  });
  it("trims trailing space when unit missing", () => {
    expect(progressSuffix(100, "")).toBe("/100");
  });
  it("returns empty when both empty", () => {
    expect(progressSuffix(null, "")).toBe("");
    expect(progressSuffix(undefined, undefined)).toBe("");
  });
});

describe("progressCh", () => {
  it("returns digit count of max", () => {
    expect(progressCh(100)).toBe(3);
    expect(progressCh(9)).toBe(1);
  });
  it("falls back to 4 when max is null", () => {
    expect(progressCh(null)).toBe(4);
    expect(progressCh(undefined)).toBe(4);
  });
});

describe("clampProgress", () => {
  it("clamps to zero", () => {
    expect(clampProgress(-5, 100)).toBe(0);
    expect(clampProgress(-5, null)).toBe(0);
  });
  it("clamps to max", () => {
    expect(clampProgress(150, 100)).toBe(100);
  });
  it("rounds to one decimal", () => {
    expect(clampProgress(3.14, null)).toBe(3.1);
    expect(clampProgress(3.16, null)).toBe(3.2);
  });
});

describe("parseProgressDraft", () => {
  it("parses integer string", () => {
    expect(parseProgressDraft("5")).toBe(5);
  });
  it("parses decimal with comma", () => {
    expect(parseProgressDraft("5,5")).toBe(5.5);
  });
  it("parses decimal with dot", () => {
    expect(parseProgressDraft("5.5")).toBe(5.5);
  });
  it("returns 0 for empty string (matches Number(''))", () => {
    expect(parseProgressDraft("")).toBe(0);
  });
  it("returns null for non-numeric", () => {
    expect(parseProgressDraft("abc")).toBeNull();
  });
  it("returns null for undefined draft", () => {
    expect(parseProgressDraft(undefined)).toBeNull();
  });
});

describe("resolveWorkProgressMeta", () => {
  const progressConfig = {
    subtypeField: {
      type_sub: "subKind",
    },
    rules: {
      type_bounded: { maxField: "limitVal", unit: "u1", step: 1 },
      type_unbounded: { maxField: null, unit: "u2", step: 0.5 },
      type_sub: {
        sub_a: { maxField: "subAVal", unit: "ua", step: 1 },
        sub_b: { maxField: "subBVal", unit: "ub", step: 2 },
      },
    },
  };

  it("resolves maximum, unit and step for bounded type", () => {
    expect(resolveWorkProgressMeta({ workType: "type_bounded", limitVal: "320" }, progressConfig)).toEqual({
      maximum: 320,
      unit: "u1",
      step: 1,
    });
  });

  it("returns null maximum when limit field is empty, zero or invalid", () => {
    expect(resolveWorkProgressMeta({ workType: "type_bounded", limitVal: "" }, progressConfig).maximum).toBeNull();
    expect(resolveWorkProgressMeta({ workType: "type_bounded", limitVal: 0 }, progressConfig).maximum).toBeNull();
    expect(resolveWorkProgressMeta({ workType: "type_bounded", limitVal: -10 }, progressConfig).maximum).toBeNull();
  });

  it("resolves unbounded type with custom step", () => {
    expect(resolveWorkProgressMeta({ workType: "type_unbounded" }, progressConfig)).toEqual({
      maximum: null,
      unit: "u2",
      step: 0.5,
    });
  });

  it("resolves subtyped rules based on subtypeField", () => {
    expect(resolveWorkProgressMeta({ workType: "type_sub", subKind: "sub_b", subBVal: 12 }, progressConfig)).toEqual({
      maximum: 12,
      unit: "ub",
      step: 2,
    });
  });

  it("falls back safely when workType or subtype is unknown", () => {
    expect(resolveWorkProgressMeta({ workType: "unknown" }, progressConfig)).toEqual({
      maximum: null,
      unit: "",
      step: 1,
    });
    expect(resolveWorkProgressMeta({ workType: "type_sub", subKind: "missing" }, progressConfig)).toEqual({
      maximum: null,
      unit: "",
      step: 1,
    });
  });
});
