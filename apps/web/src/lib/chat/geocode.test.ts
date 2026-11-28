import { describe, expect, it } from "vitest";
import { createNominatimGeocoder, isVaguePlaceQuery, parseNominatimResults } from "./geocode";
import { isInRio, lookupPlace, RIO_BOUNDS } from "./places";

describe("lookupPlace station and terminal matching", () => {
  it.each([
    ["gentileza", "Terminal Gentileza"],
    ["Terminal Gentileza", "Terminal Gentileza"],
    ["Terminal Intermodal Gentileza", "Terminal Gentileza"],
    ["TIG", "Terminal Gentileza"],
    ["praia formosa", "VLT Praia Formosa"],
    ["Tijuca", "Tijuca"],
  ])("resolves %s locally to %s", (query, expectedName) => {
    const place = lookupPlace(query);
    expect(place).toBeDefined();
    expect(place?.name).toBe(expectedName);
    expect(isInRio(place!.location)).toBe(true);
  });

  it("resolves Metrô stations by short name", () => {
    const siqueira = lookupPlace("siqueira campos");
    expect(siqueira).toBeDefined();
    expect(siqueira?.name).toMatch(/Siqueira Campos/i);
    expect(isInRio(siqueira!.location)).toBe(true);

    const cardeal = lookupPlace("cardeal arcoverde");
    expect(cardeal).toBeDefined();
    expect(cardeal?.name).toMatch(/Cardeal Arcoverde/i);
    expect(isInRio(cardeal!.location)).toBe(true);
  });

  it("strips platform suffixes from GTFS terminal stops", () => {
    const place = lookupPlace("Terminal Alvorada");
    expect(place).toBeDefined();
    expect(place?.name).toBe("Terminal Alvorada");
    expect(place?.name).not.toContain("::");
    expect(lookupPlace("alvorada")?.name).toBe("Terminal Alvorada");
  });
});

describe("parseNominatimResults", () => {
  it("parses a valid hit inside Rio", () => {
    const raw = [
      {
        lat: "-22.8968",
        lon: "-43.2007",
        name: "Porto Carioca",
        display_name: "Porto Carioca, Santo Cristo, Rio de Janeiro, Brasil",
      },
    ];
    expect(parseNominatimResults(raw, "porto carioca")).toEqual({
      name: "Porto Carioca",
      location: { lat: -22.8968, lng: -43.2007 },
    });
  });

  it("rejects coordinates outside Rio and picks the first valid Rio result", () => {
    const onlyOutside = [{ lat: "-23.5505", lon: "-46.6333", name: "São Paulo" }];
    expect(parseNominatimResults(onlyOutside, "sp")).toBeUndefined();

    const mixed = [
      { lat: "-23.5505", lon: "-46.6333", name: "Porto Carioca SP" },
      { lat: "-22.8968", lon: "-43.2007", name: "Porto Carioca" },
    ];
    expect(parseNominatimResults(mixed, "porto carioca")).toEqual({
      name: "Porto Carioca",
      location: { lat: -22.8968, lng: -43.2007 },
    });
  });

  it("rejects results inside RIO_BOUNDS whose municipality is not Rio de Janeiro (e.g. Niterói)", () => {
    const charitasNiteroi = [
      {
        lat: "-22.9275",
        lon: "-43.0955",
        name: "Casa",
        address: { suburb: "Charitas", city: "Niterói", municipality: "Niterói" },
      },
    ];
    expect(isInRio({ lat: -22.9275, lng: -43.0955 })).toBe(true);
    expect(parseNominatimResults(charitasNiteroi, "casa")).toBeUndefined();

    const niteroiThenRio = [
      ...charitasNiteroi,
      {
        lat: "-22.901344",
        lon: "-43.207365",
        name: "Porto Carioca",
        address: { suburb: "Santo Cristo", city: "Rio de Janeiro", municipality: "Rio de Janeiro" },
      },
    ];
    expect(parseNominatimResults(niteroiThenRio, "porto carioca")).toEqual({
      name: "Porto Carioca",
      location: { lat: -22.901344, lng: -43.207365 },
    });
  });

  it("falls back to first display_name segment when name is empty, then fallbackName", () => {
    const withDisplay = [
      {
        lat: "-22.8968",
        lon: "-43.2007",
        name: "   ",
        display_name: "Rua da Gamboa, Gamboa, Rio de Janeiro",
      },
    ];
    expect(parseNominatimResults(withDisplay, "gamboa")).toEqual({
      name: "Rua da Gamboa",
      location: { lat: -22.8968, lng: -43.2007 },
    });

    const withoutLabels = [{ lat: "-22.8968", lon: "-43.2007" }];
    expect(parseNominatimResults(withoutLabels, "Meu Destino")).toEqual({
      name: "Meu Destino",
      location: { lat: -22.8968, lng: -43.2007 },
    });
  });

  it.each([
    null,
    "not an array",
    { error: "Unable to geocode" },
    [{ lat: "abc", lon: "-43.2" }],
    [{ lat: "", lon: "-43.2" }],
    [{ lat: "NaN", lon: "-43.2" }],
  ])("rejects malformed payload %j", (raw) => {
    expect(parseNominatimResults(raw, "fallback")).toBeUndefined();
  });
});

describe("createNominatimGeocoder", () => {
  it("sends Rio viewbox, bounded=1, pt-BR, and User-Agent headers", async () => {
    const calls: { url: URL; headers: Headers }[] = [];
    const fetchMock: typeof globalThis.fetch = async (input, init) => {
      calls.push({ url: new URL(String(input)), headers: new Headers(init?.headers) });
      return new Response(
        JSON.stringify([{ lat: "-22.8968", lon: "-43.2007", name: "Porto Carioca" }]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const geocode = createNominatimGeocoder({
      fetch: fetchMock,
      minIntervalMs: 0,
      userAgent: "KoeRio-Test/1.0",
    });

    const result = await geocode("Porto Carioca");
    expect(result).toEqual({ name: "Porto Carioca", location: { lat: -22.8968, lng: -43.2007 } });
    expect(calls).toHaveLength(1);

    const { url, headers } = calls[0]!;
    expect(url.searchParams.get("q")).toBe("Porto Carioca, Rio de Janeiro");
    expect(url.searchParams.get("format")).toBe("jsonv2");
    expect(url.searchParams.get("addressdetails")).toBe("1");
    expect(url.searchParams.get("viewbox")).toBe(
      `${RIO_BOUNDS.west},${RIO_BOUNDS.north},${RIO_BOUNDS.east},${RIO_BOUNDS.south}`,
    );
    expect(url.searchParams.get("bounded")).toBe("1");
    expect(url.searchParams.get("limit")).toBe("3");
    expect(url.searchParams.get("countrycodes")).toBe("br");
    expect(url.searchParams.get("accept-language")).toBe("pt-BR");
    expect(headers.get("user-agent")).toBe("KoeRio-Test/1.0");
    expect(headers.get("accept")).toBe("application/json");

    await geocode("Rua do Ouvidor, Rio de Janeiro");
    expect(calls[1]!.url.searchParams.get("q")).toBe("Rua do Ouvidor, Rio de Janeiro");
  });

  it("caches hits and misses until TTL expires", async () => {
    let clock = 1_000_000;
    let fetches = 0;
    const fetchMock: typeof globalThis.fetch = async (input) => {
      fetches++;
      const q = new URL(String(input)).searchParams.get("q") ?? "";
      if (q.startsWith("Porto")) {
        return new Response(JSON.stringify([{ lat: "-22.8968", lon: "-43.2007", name: "Porto Carioca" }]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    };

    const geocode = createNominatimGeocoder({
      fetch: fetchMock,
      minIntervalMs: 0,
      cacheTtlMs: 10_000,
      missTtlMs: 2_000,
      now: () => clock,
    });

    expect(await geocode("Porto Carioca")).toEqual({ name: "Porto Carioca", location: { lat: -22.8968, lng: -43.2007 } });
    expect(await geocode("porto carioca")).toEqual({ name: "Porto Carioca", location: { lat: -22.8968, lng: -43.2007 } });
    expect(fetches).toBe(1);

    clock += 10_001;
    await geocode("Porto Carioca");
    expect(fetches).toBe(2);

    expect(await geocode("Lugar Inexistente")).toBeUndefined();
    expect(await geocode("lugar inexistente")).toBeUndefined();
    expect(fetches).toBe(3);

    clock += 2_001;
    expect(await geocode("Lugar Inexistente")).toBeUndefined();
    expect(fetches).toBe(4);
  });

  it("does not cache HTTP 500 or network errors", async () => {
    let attempt = 0;
    const logs: string[] = [];
    const fetchMock: typeof globalThis.fetch = async () => {
      attempt++;
      if (attempt === 1) return new Response("error", { status: 500 });
      if (attempt === 2) throw new TypeError("fetch failed");
      return new Response(JSON.stringify([{ lat: "-22.8968", lon: "-43.2007", name: "Porto Carioca" }]), { status: 200 });
    };

    const geocode = createNominatimGeocoder({
      fetch: fetchMock,
      minIntervalMs: 0,
      log: (line) => logs.push(line),
    });

    expect(await geocode("Porto Carioca")).toBeUndefined();
    expect(await geocode("Porto Carioca")).toBeUndefined();
    expect(await geocode("Porto Carioca")).toEqual({ name: "Porto Carioca", location: { lat: -22.8968, lng: -43.2007 } });
    expect(attempt).toBe(3);
    expect(logs).toHaveLength(2);
    expect(logs.every((l) => !l.includes("Porto Carioca"))).toBe(true);
  });

  it("deduplicates concurrent in-flight calls for the same place", async () => {
    let fetches = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock: typeof globalThis.fetch = async () => {
      fetches++;
      await gate;
      return new Response(JSON.stringify([{ lat: "-22.8968", lon: "-43.2007", name: "Porto Carioca" }]), { status: 200 });
    };

    const geocode = createNominatimGeocoder({ fetch: fetchMock, minIntervalMs: 0 });
    const first = geocode("Porto Carioca");
    const second = geocode("  porto carioca ");
    release();

    const [a, b] = await Promise.all([first, second]);
    expect(fetches).toBe(1);
    expect(a).toEqual(b);
    expect(a?.name).toBe("Porto Carioca");
  });

  it("skips fetch for empty or too-short queries", async () => {
    let fetches = 0;
    const geocode = createNominatimGeocoder({
      fetch: async () => {
        fetches++;
        return new Response("[]", { status: 200 });
      },
      minIntervalMs: 0,
    });

    expect(await geocode("")).toBeUndefined();
    expect(await geocode("   ")).toBeUndefined();
    expect(await geocode("a")).toBeUndefined();
    expect(await geocode(" o ")).toBeUndefined();
    expect(await geocode("oi")).toBeUndefined();
    expect(fetches).toBe(0);
  });

  it("returns undefined on timeout without throwing", async () => {
    const logs: string[] = [];
    const fetchMock: typeof globalThis.fetch = async (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError")));
      });

    const geocode = createNominatimGeocoder({
      fetch: fetchMock,
      timeoutMs: 25,
      minIntervalMs: 0,
      log: (line) => logs.push(line),
    });

    expect(await geocode("Porto Carioca")).toBeUndefined();
    expect(logs).toHaveLength(1);
  });

  it("blocks vague and possessive place names without calling fetch", async () => {
    let fetches = 0;
    const geocode = createNominatimGeocoder({
      fetch: async () => {
        fetches++;
        return new Response("[]", { status: 200 });
      },
      minIntervalMs: 0,
    });

    const vague = [
      "casa",
      "minha casa",
      "casa da minha mãe",
      "trabalho",
      "meu trabalho",
      "serviço",
      "escola",
      "faculdade",
      "aqui",
      "ponto",
      "ponto de ônibus",
      "mercado",
      "shopping",
      "praia",
    ];
    for (const term of vague) {
      expect(isVaguePlaceQuery(term)).toBe(true);
      expect(await geocode(term)).toBeUndefined();
    }
    expect(fetches).toBe(0);

    expect(isVaguePlaceQuery("Porto Carioca")).toBe(false);
    expect(isVaguePlaceQuery("Shopping Tijuca")).toBe(false);
    expect(isVaguePlaceQuery("Praia Vermelha")).toBe(false);
  });

  it("bounds total queue wait with maxWaitMs under concurrent requests", async () => {
    let fetches = 0;
    const geocode = createNominatimGeocoder({
      fetch: async () => {
        fetches++;
        return new Response(
          JSON.stringify([{ lat: "-22.901344", lon: "-43.207365", name: "Porto Carioca" }]),
          { status: 200 },
        );
      },
      minIntervalMs: 120,
      maxWaitMs: 60,
      timeoutMs: 60,
    });

    const first = geocode("Porto Carioca");
    const second = geocode("Rua Equador");
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1?.name).toBe("Porto Carioca");
    expect(r2).toBeUndefined();
    expect(fetches).toBe(1);
  });
});
