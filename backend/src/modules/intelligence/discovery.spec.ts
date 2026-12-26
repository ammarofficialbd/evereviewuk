import { chromium } from "playwright";
import axios from "axios";
import { discoverMaps, mapsKey } from "./maps-browser";
import { PlacesProviderService } from "../scraping/places-provider.service";

afterEach(() => jest.restoreAllMocks());

it("scrolls past previously collected Maps pages before counting five new shops", async () => {
  const query = "Electronics stores London";
  let pageIndex = 0;
  const locator = {
    first: () => locator,
    locator: () => locator,
    getByText: () => locator,
    count: async () => 0,
    waitFor: async () => {},
    evaluate: async () => {
      pageIndex++;
    },
    evaluateAll: async () =>
      Array.from({ length: 5 }, (_, i) => ({
        href:
          "https://www.google.com/maps/place/shop/data=!1s0x1%3A" +
          (pageIndex * 5 + i),
        label: "Shop",
      })),
  };
  const page = {
    locator: () => locator,
    on: jest.fn(),
    setDefaultTimeout: jest.fn(),
    goto: async () => ({ ok: () => true, status:()=>200,headers:()=>({}) }),
    url: () => "https://www.google.com/maps/search/test",
    waitForFunction: async () => {},
  };
  jest.spyOn(chromium, "launch").mockResolvedValue({
    newContext: async () => ({ newPage: async () => page, route: jest.fn() }),
    close: async () => {},
  } as unknown as Awaited<ReturnType<typeof chromium.launch>>);
  const seen = new Set<string>();
  for (let run = 0; run < 5; run++) {
    pageIndex = 0;
    const items = await discoverMaps(query, 5, async () => {}, seen);
    expect(items).toHaveLength(5);
    for (const item of items) seen.add(mapsKey(item.maps!.href));
    expect(seen.size).toBe((run + 1) * 5);
  }
  expect(
    seen.has(
      mapsKey("https://www.google.com/maps/place/new-name/data=!1s0x1:0"),
    ),
  ).toBe(true);
});

it("follows Places pagination and returns only remaining unseen IDs", async () => {
  jest.replaceProperty(process, "env", {
    ...process.env,
    GOOGLE_MAPS_API_KEY: "test",
  });
  jest
    .spyOn(axios, "post")
    .mockResolvedValueOnce({
      data: { places: [{ id: "old" }], nextPageToken: "next" },
    })
    .mockResolvedValueOnce({
      data: { places: [{ id: "old" }, { id: "new" }] },
    });
  expect(
    await new PlacesProviderService().search(
      "London",
      "en",
      1,
      async () => {},
      new Set(["old"]),
    ),
  ).toEqual([{ placeId: "new" }]);
});
