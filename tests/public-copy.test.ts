import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generatePublicCopy, buildPublicCopyFacts, parsePublicCopy, stripUnknownUrls } from "@/lib/events/public-copy-ai";

const SECRET = "door code 8841 — staff only";

const sample = {
  title: "River Night",
  publicDescription: "A downtown show.\nDetails at https://flobamadowntown.com/shows.",
  startsAt: "2026-12-19T02:00:00.000Z",
  timeZone: "America/Chicago",
  locationLabel: "Main room",
  venueName: "FloBama",
  hosts: ["The Blue Notes"],
  ticketUrl: "https://tickets.example.com/river",
  coverLabel: "$10",
  isTicketed: true,
  eventType: "live_music",
  internalNotes: SECRET,
};

describe("public copy facts", () => {
  it("keeps only public paste fields", () => {
    const facts = buildPublicCopyFacts(sample as Parameters<typeof buildPublicCopyFacts>[0] & { internalNotes: string });
    expect(facts.title).toBe("River Night");
    expect(facts.when).toContain("December 18, 2026");
    expect(facts.where).toBe("FloBama · Main room");
    expect(facts.hosts).toBe("The Blue Notes");
    expect(facts.price).toBe("$10");
    expect(JSON.stringify(facts)).not.toContain(SECRET);
    expect(JSON.stringify(facts).toLowerCase()).not.toContain("internal");
  });

  it("drops links the facts do not contain", () => {
    const facts = buildPublicCopyFacts(sample);
    const cleaned = stripUnknownUrls(
      "Doors at the link https://flobamadowntown.com/shows and a made-up https://evil.example/nope.",
      ["https://flobamadowntown.com/shows"],
    );
    expect(cleaned).toContain("https://flobamadowntown.com/shows");
    expect(cleaned).not.toContain("evil.example");
    const parsed = parsePublicCopy(
      {
        title: "River Night",
        description: "A downtown show. Details at https://flobamadowntown.com/shows. Secret set at https://evil.example/nope.",
      },
      facts,
    );
    expect(parsed?.description).toContain("https://flobamadowntown.com/shows");
    expect(parsed?.description).not.toContain("evil.example");
  });
});

describe("generate public copy", () => {
  it("stays on the template path when OpenAI is not configured", async () => {
    const result = await generatePublicCopy(sample, { config: null });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.configured).toBe(false);
      expect(result.message).toContain("OPENAI_API_KEY");
    }
  });

  it("does not call OpenAI when there are no public facts", async () => {
    let called = false;
    const result = await generatePublicCopy(
      {},
      {
        config: { apiKey: "sk-test", model: "gpt-4.1-mini" },
        fetchImpl: async () => {
          called = true;
          return new Response("{}", { status: 200 });
        },
      },
    );
    expect(called).toBe(false);
    expect(result.ok).toBe(false);
  });

  it("sends only the public facts and strips unknown links from the reply", async () => {
    let sent = "";
    const result = await generatePublicCopy(sample, {
      config: { apiKey: "sk-test", model: "gpt-4.1-mini" },
      fetchImpl: async (input, init) => {
        sent = String(input);
        const payload = JSON.parse(String(init?.body)) as { input: string };
        const facts = JSON.parse(payload.input) as { title?: string };
        expect(facts.title).toBe("River Night");
        expect(payload.input).not.toContain(SECRET);
        return new Response(
          JSON.stringify({
            output_text: JSON.stringify({
              title: "River Night at FloBama",
              description:
                "The Blue Notes play a downtown show. Details at https://flobamadowntown.com/shows. Extra at https://evil.example/nope.",
            }),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    expect(sent).toBe("https://api.openai.com/v1/responses");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.title).toBe("River Night at FloBama");
      expect(result.description).toContain("https://flobamadowntown.com/shows");
      expect(result.description).not.toContain("evil.example");
    }
  });

  it("falls back when the model reply is empty", async () => {
    const result = await generatePublicCopy(sample, {
      config: { apiKey: "sk-test", model: "gpt-4.1-mini" },
      fetchImpl: async () => new Response(JSON.stringify({ output_text: "" }), { status: 200 }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("template");
  });
});

describe("public copy auth", () => {
  it("checks the staff session before calling OpenAI", () => {
    const source = readFileSync("src/actions/public-copy.ts", "utf8");
    expect(source).toContain("getStaffContext");
    expect(source).toContain('hasMenu(context.menus, "programming")');
    expect(source).not.toContain("NEXT_PUBLIC_OPENAI");
  });
});
