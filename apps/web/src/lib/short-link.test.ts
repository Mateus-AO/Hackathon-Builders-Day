import { describe, expect, it } from "vitest";
import { parseShortRoute, shortRoutePath } from "./short-link";

const centro = { location: { lat: -22.9068, lng: -43.1772 }, name: "Centro" };
const copa = { location: { lat: -22.9711, lng: -43.1822 }, name: "praia de copacabana" };

function roundTrip(path: string) {
  return parseShortRoute(path.split("/").slice(2));
}

describe("short route link", () => {
  it("encodes both points in a 12-character code with readable names", () => {
    const path = shortRoutePath({ origin: centro, destination: copa });
    expect(path).toMatch(/^\/r\/[0-9a-z]{12}\/Centro\/praia-de-copacabana$/);
    expect(roundTrip(path!)).toEqual({ origin: centro, destination: copa });
  });

  it("keeps accents and drops missing names", () => {
    const maracana = { location: { lat: -22.9121, lng: -43.2302 }, name: "Maracanã" };
    const gps = { location: { lat: -22.9649, lng: -43.1786 } };
    const path = shortRoutePath({ origin: gps, destination: maracana })!;
    expect(path).toMatch(/^\/r\/[0-9a-z]{12}\/-\/Maracan%C3%A3$/);
    expect(roundTrip(path)).toEqual({ origin: gps, destination: maracana });

    const nameless = shortRoutePath({ origin: gps, destination: { location: maracana.location } })!;
    expect(nameless).toMatch(/^\/r\/[0-9a-z]{12}$/);
    expect(roundTrip(nameless)).toEqual({ origin: gps, destination: { location: maracana.location } });
  });

  it("returns null for points outside the covered area and rejects bad codes", () => {
    expect(shortRoutePath({ origin: { location: { lat: 0, lng: 0 } }, destination: copa })).toBeNull();
    expect(parseShortRoute(["nope"])).toBeNull();
    expect(parseShortRoute([])).toBeNull();
    expect(roundTrip("/r/000000000000/%E0%A4%A/x")?.origin.name).toBeUndefined();
  });
});
