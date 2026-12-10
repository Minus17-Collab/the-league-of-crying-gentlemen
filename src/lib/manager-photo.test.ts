import { describe, expect, it } from "vitest";
import { managerInitials, managerPhotoSrc } from "./manager-photo";

describe("managerPhotoSrc", () => {
  it("uses the lower-cased first name", () => {
    expect(managerPhotoSrc("Trevon Benjamin")).toBe("/manager-photos/trevon.jpg");
  });
  it("ignores surrounding and repeated whitespace", () => {
    expect(managerPhotoSrc("  Bradly   Major ")).toBe("/manager-photos/bradly.jpg");
  });
});

describe("managerInitials", () => {
  it("takes the first letter of the first two names", () => {
    expect(managerInitials("marcus faison")).toBe("MF");
  });
  it("ignores a double space between names (real data: \"jacob  grant\")", () => {
    expect(managerInitials("jacob  grant")).toBe("JG");
    expect(managerPhotoSrc("jacob  grant")).toBe("/manager-photos/jacob.jpg");
  });
  it("handles a single name", () => {
    expect(managerInitials("Zack")).toBe("Z");
  });
  it("stops after two names", () => {
    expect(managerInitials("Mary Ann Smith")).toBe("MA");
  });
});
