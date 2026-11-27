import { io } from "socket.io-client";
import { closeApp, getApp, token } from "./helpers.js";
/** 07 §4: the realtime namespace accepts a signed in user, joins scope rooms, and refuses a missing token. */
describe("realtime", () => {
  let base = "";
  const open = [];
  beforeAll(async () => {
    const server = (await getApp()).getHttpServer();
    await new Promise((ok) => server.listen(0, ok));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await closeApp();
  });
  const connect = (auth, transports) => {
    const s = io(`${base}/rt`, { auth, transports, reconnection: false, timeout: 5000 });
    open.push(s);
    return s;
  };
  it.each([["websocket"], ["polling"]])(
    "a branch manager connects over %s and joins the branch room",
    async (transport) => {
      const s = connect({ token: await token("hydManager") }, [transport]);
      const ready = await new Promise((ok, fail) => {
        s.on("ready", ok);
        s.on("connect_error", fail);
        setTimeout(() => fail(new Error("no ready event")), 8000);
      });
      expect(ready.rooms.some((r) => r.startsWith("branch:"))).toBe(true);
    },
  );
  it("disconnects a client without a token", async () => {
    const s = connect({}, ["websocket"]);
    await new Promise((ok, fail) => {
      s.on("disconnect", () => ok());
      setTimeout(() => fail(new Error("not disconnected")), 8000);
    });
  });
});
