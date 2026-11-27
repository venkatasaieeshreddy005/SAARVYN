import { closeApp, getApp } from "./helpers.js";
/** 12 §2: every route declares a permission, @Public, @SignedIn, @PartnerApi or @Guest. */
describe("route declarations", () => {
  afterAll(closeApp);
  it("has no route without an authorisation declaration", async () => {
    const { routesWithoutAuthDecl } = await import("../src/app.js");
    expect(routesWithoutAuthDecl((await getApp()).registered)).toEqual([]);
  });
});
