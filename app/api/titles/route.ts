import { NextRequest, NextResponse } from "next/server";

const HOOKS = [
  "The Truth About",
  "I Tried",
  "I Can't Believe",
  "The Secret To",
  "How I",
  "Why I",
  "What No One Tells You About",
  "Stop Doing This",
  "This Changed Everything",
  "From 0 to 100 in",
  "I Was Wrong About",
  "Before You",
  "You Need to See",
  "The Biggest Mistake in",
  "Do This to",
  "This is How",
  "Nobody Talks About",
  "The Ultimate Guide to",
  "Exposed:",
  "My Honest Review of",
];

const POWER_WORDS = [
  "Insane",
  "Genius",
  "Shocking",
  "Ultimate",
  "Crazy",
  "Surprising",
  "Brutally Honest",
  "Game-Changing",
  "Unbelievable",
  "Simple",
  "Powerful",
  "Proven",
  "Weird",
  "New",
  "Secret",
  "Savage",
  "Explosive",
  "Wild",
  "Controversial",
  "Must-See",
];

function dedupeKeepTop(arr: string[], limit: number) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
    if (out.length >= limit) break;
  }
  return out;
}

export async function POST(req: NextRequest) {
  const { idea } = await req.json();
  const seed = (typeof idea === "string" ? idea : "your idea").trim();

  const withTemplate = (t: string) => {
    return t
      .replace(/\bthis\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  };

  // Attempt OpenAI if key exists
  const key = process.env.OPENAI_API_KEY;
  if (key) {
    try {
      const prompt = `Generate 20 punchy, click-worthy YouTube titles (max 60 chars each) based on this idea: "${seed}". Vary hooks, power words, and specificity. Return as a JSON array of strings only.`;
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: "You write viral YouTube titles." },
            { role: "user", content: prompt },
          ],
          temperature: 0.9,
        }),
      });
      const data = await resp.json();
      const content =
        data?.choices?.[0]?.message?.content ??
        "[]";
      let titles: string[] = [];
      try {
        titles = JSON.parse(content);
      } catch {
        // fallback: split lines if model didn't return JSON
        titles = String(content)
          .split("\n")
          .map((s: string) => s.replace(/^\d+[\).\-\s]+/, "").trim())
          .filter(Boolean)
          .slice(0, 20);
      }
      return NextResponse.json({ titles: dedupeKeepTop(titles, 20) });
    } catch {
      // fall through to local generation
    }
  }

  // Local generator fallback (no external API)
  const base = seed.replace(/^[\s"'`]+|[\s"'`]+$/g, "");
  const variants: string[] = [];
  for (let i = 0; i < HOOKS.length; i++) {
    const hook = HOOKS[i];
    const word = POWER_WORDS[i % POWER_WORDS.length];
    variants.push(withTemplate(`${hook} ${word} ${base}`));
    variants.push(withTemplate(`${hook} ${base} (${word})`));
  }
  const cleaned = variants
    .map((t) => t.replace(/\s+/g, " ").trim())
    .map((t) => (t.length > 60 ? t.slice(0, 57) + "..." : t));

  return NextResponse.json({ titles: dedupeKeepTop(cleaned, 20) });
}
