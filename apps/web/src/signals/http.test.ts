import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createTransitSignalProvider } from "./index";
import { vehicleSegment } from "./test-segments";

const AT = "2026-11-28T14:00:00-03:00";
const segment = (id: string) =>
  vehicleSegment(id, [
    { lat: -22.9, lng: -43.2 },
    { lat: -22.9, lng: -43.19 },
  ]);

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  server = createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/signals`;
}

const replyWith = (body: unknown, status = 200) =>
  serve((_req, res) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });

const providerFor = (url: string) => createTransitSignalProvider({ TRANSIT_SIGNAL_URL: url });

describe("remote TransitSignalProvider (TRANSIT_SIGNAL_URL)", () => {
  it("posts the segments and time, and fills segments the service omits", async () => {
    let received: unknown;
    const url = await serve((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received = { method: req.method, body: JSON.parse(body) };
        res.end(JSON.stringify({ signals: { a: { blocked: true, riskScore: 0.5, reasons: ["via fechada"] } } }));
      });
    });

    const provider = providerFor(url);
    const signals = await provider.getSignals([segment("a"), segment("b")], AT);

    expect(provider.source).toBe("remote");
    expect(received).toEqual({ method: "POST", body: { at: AT, segments: [segment("a"), segment("b")] } });
    expect(signals.get("a")).toEqual({ blocked: true, riskScore: 0.5, reasons: ["via fechada"] });
    expect(signals.get("b")).toEqual({ blocked: false, reasons: [] });
  });

  it("treats null optional fields as absent, as many serializers send them", async () => {
    const url = await replyWith({
      signals: { a: { blocked: false, riskScore: null, delaySeconds: null, reasons: [] } },
    });

    const signals = await providerFor(url).getSignals([segment("a")], AT);

    expect(signals.get("a")).toStrictEqual({ blocked: false, reasons: [] });
  });

  it("rejects instead of falling back to samples when the service errors", async () => {
    const url = await replyWith({}, 503);

    await expect(providerFor(url).getSignals([segment("a")], AT)).rejects.toThrow("503");
  });

  it.each([
    ["no signals object", {}],
    ["blocked missing", { signals: { a: { reasons: [] } } }],
    ["reasons not strings", { signals: { a: { blocked: false, reasons: [1] } } }],
    ["risk above 1", { signals: { a: { blocked: false, riskScore: 7, reasons: [] } } }],
    ["negative delay", { signals: { a: { blocked: false, delaySeconds: -1, reasons: [] } } }],
  ])("rejects an off-contract response: %s", async (_name, body) => {
    const url = await replyWith(body);

    await expect(providerFor(url).getSignals([segment("a")], AT)).rejects.toThrow("TransitSignal");
  });

  it("gives up on a service that never answers", async () => {
    const url = await serve(() => {});

    await expect(providerFor(url).getSignals([segment("a")], AT)).rejects.toThrow(/timeout|abort/i);
  }, 4000);
});
