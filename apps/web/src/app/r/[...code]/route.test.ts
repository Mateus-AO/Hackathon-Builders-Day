import { describe, expect, it } from "vitest";
import { shortRoutePath } from "@/lib/short-link";
import { GET } from "./route";

describe("GET /r/...", () => {
  it("redirects the short link to the /rotas deep link", () => {
    const path = shortRoutePath({
      origin: { location: { lat: -22.9068, lng: -43.1772 }, name: "Centro" },
      destination: { location: { lat: -22.9121, lng: -43.2302 }, name: "Maracanã" },
    });
    const res = GET(new Request(`https://app.test${path}`));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://app.test/rotas?from=-22.9068,-43.1772&to=-22.9121,-43.2302&fromName=Centro&toName=Maracan%C3%A3",
    );
  });

  it("sends a broken code to the home page", () => {
    expect(GET(new Request("https://app.test/r/xyz")).headers.get("location")).toBe("https://app.test/");
  });
});
