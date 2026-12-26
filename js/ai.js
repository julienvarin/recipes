// Optional AI parsing with Claude Haiku. The API key is stored on this device only.

const SDK_URL = "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@0.132.1/+esm";
const MODEL = "claude-haiku-5-5";
// Claude Haiku 5.5 list prices in US dollars per token (prompts under 100K tokens).
const PRICE = { input: 0.1 / 1e6, output: 0.5 / 1e6 };

export const COURSES = ["main", "starter", "dessert", "side", "breakfast", "snack", "drink", "sauce"];
export const DIFFICULTIES = ["easy", "medium", "hard"];
export const TAGS = ["one-pot", "few", "make-ahead", "no-cook", "freezer", "light", "guests", "vegetarian", "vegan"];
// "few" (few ingredients) is counted by the app, not judged by the AI.
const AI_TAGS = TAGS.filter((t) => t !== "few");

const TAG_PROPERTIES = {
  difficulty: { type: "string", enum: [...DIFFICULTIES, ""] },
  tags: { type: "array", items: { type: "string", enum: AI_TAGS } },
};
const TAG_SCHEMA = { type: "object", additionalProperties: false, required: ["difficulty", "tags"], properties: TAG_PROPERTIES };
const TAG_RULES = `- difficulty: for an ordinary home cook. "easy" = a few simple actions, hard to get wrong; "medium" = several things to manage, or some technique or timing; "hard" = demanding technique or many stages where precision matters. Judge the work, not the waiting time. "" only if there is no recipe.
- tags: only those that clearly apply, usually 0-3. "one-pot" = the whole dish cooks in a single pot, pan or tray; "make-ahead" = the dish can be fully prepared the day before; "no-cook" = nothing is heated; "freezer" = the finished dish freezes well; "light" = fresh and low in fat and sugar; "guests" = a dish to impress or to share at a table of guests; "vegetarian" = no meat or fish; "vegan" = no animal products at all (then also give "vegetarian").`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["has_recipe", "title", "language", "servings", "total_minutes", "course", "difficulty", "tags", "ingredients", "steps", "notes"],
  properties: {
    has_recipe: { type: "boolean", description: "false if the caption or photo contains no usable recipe" },
    title: { type: "string" },
    language: { type: "string", enum: ["en", "fr"] },
    servings: { type: "string", description: 'e.g. "4 personnes", "2 servings", or ""' },
    total_minutes: { type: "integer", description: "estimated time from start to plate, including cooking and resting; 0 if there is no recipe" },
    course: { type: "string", enum: [...COURSES, ""] },
    ...TAG_PROPERTIES,
    ingredients: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["qty", "name", "group"],
        properties: {
          qty: { type: "string", description: 'amount with a short unit, e.g. "300 g", "½ càs", "2", or ""' },
          name: { type: "string", description: 'what to buy, short and capitalised, without "de"/"of", e.g. "Lentilles cuites", "Beurre de cacahuète"' },
          group: { type: "string", description: 'sub-list name such as "Sauce", or ""' },
        },
      },
    },
    steps: { type: "array", items: { type: "string" } },
    notes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["step", "text"],
        properties: {
          step: { type: "integer", description: "number of the step in steps it helps with, counting from 1, or 0 if it is about the whole recipe" },
          text: { type: "string" },
        },
      },
    },
  },
};

const SYSTEM = `You turn a recipe into a quick-reference recipe card for someone cooking. You get either an Instagram caption or photos of a page (a cookbook, a magazine, a handwritten note).

Rules:
- Write in the recipe's language: a French recipe gives a French card, an English recipe an English card. Never translate.
- Photos: several photos are pages of the same recipe, in order. If other recipes are visible too, keep only the main, most complete one. Leave out page numbers, introductions and nutrition facts. If an amount can't be read, leave qty empty rather than guess.
- title: short dish name, no emojis.
- ingredients: one item each, no emojis. name is only what to buy: drop quality and marketing words ("de bonne qualité", "good quality", "bio", "organic", "homemade"), brands, prep notes ("finely chopped", "à température ambiante") and optional asides. Keep a word only when it changes what you buy (e.g. "smoked" paprika, "cooked" lentils, "dark" chocolate).
- Leave out salt, pepper and cooking oil: the cook always has them. Keep them only when a measured amount is part of the dish itself (oil in a dressing, sauce, marinade, dough or batter; salt weighed for bread or pastry). Never leave out any other ingredient.
- qty uses short units: g, kg, ml, cl, L, càs (cuillère à soupe), càc (cuillère à café), pincée for French; g, ml, tbsp, tsp, cup, pinch for English; fractions as ½ ¼ ¾. Use group only when the recipe splits ingredients into parts (dough, sauce...).
- steps: what to do, nothing else. Short, imperative, easy to follow at a glance while cooking: usually 4-8 steps, one or two actions each, at most ~20 words. Merge small actions that happen together, cut obvious or empty steps ("enjoy", "gather your ingredients", "serve and share"), and drop chit-chat, promotions, hashtags and emojis. Keep every quantity, temperature and duration exactly (write durations like "35 min", "1 h").
- notes: useful remarks the recipe gives beside its steps: tips, substitutions, what to watch for, making ahead, storage. Summarise them the same way as steps: short, one idea each, at most ~20 words, keeping quantities, temperatures and durations exactly. Set step to the one step in your list the note helps with, or 0 when it is about the recipe as a whole. Anything the cook must do belongs in steps, not here. Never repeat a step, never add advice of your own, and leave the list empty when the recipe has no such remarks.
- total_minutes: your best estimate of the whole time, preparation plus cooking plus any resting. Use the durations in the recipe when given; otherwise estimate from the steps.
- course: the kind of dish, or "" if unclear.
${TAG_RULES}
- If there is no real recipe (for example it is only in the video, or the photo shows something else), set has_recipe to false and leave the lists empty.`;

let clientPromise;
async function getClient(apiKey) {
  if (!clientPromise || clientPromise.key !== apiKey) {
    clientPromise = import(SDK_URL).then(({ default: Anthropic }) => new Anthropic({ apiKey, dangerouslyAllowBrowser: true }));
    clientPromise.key = apiKey;
  }
  return clientPromise;
}

/** The message for Claude: the photographed pages when there are any, otherwise the caption. */
export function recipeContent({ caption, pages = [] }) {
  if (!pages.length) return `Caption:\n\n${caption}`;
  return [
    ...pages.map((src) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: src.slice(src.indexOf(",") + 1) } })),
    { type: "text", text: "Make the recipe card from this page." },
  ];
}

/** Drop empty notes, and move a note pointing at a step that doesn't exist to the whole recipe (step 0). */
export function cleanNotes(notes, stepCount) {
  return (notes || [])
    .map(({ step, text }) => ({ step: step >= 1 && step <= stepCount ? step : 0, text: text.trim() }))
    .filter((n) => n.text);
}

async function ask(apiKey, system, schema, content) {
  const client = await getClient(apiKey);
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 8000,
    system,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal") throw new Error("The AI declined this recipe");
  if (response.stop_reason === "max_tokens") throw new Error("The AI answer was cut off");
  const block = response.content.find((b) => b.type === "text");
  const data = JSON.parse(block.text);
  const { input_tokens = 0, output_tokens = 0 } = response.usage || {};
  // Output tokens include the model's thinking, which is billed the same way.
  const cost = { reading: input_tokens * PRICE.input, writing: output_tokens * PRICE.output, inputTokens: input_tokens, outputTokens: output_tokens };
  return { data, cost };
}

/** source: { caption } or { pages: [JPEG data URLs] } */
export async function aiParse(source, apiKey) {
  const { data, cost } = await ask(apiKey, SYSTEM, SCHEMA, recipeContent(source));
  const recipe = {
    title: data.title,
    lang: data.language,
    servings: data.servings,
    totalMinutes: data.total_minutes > 0 ? data.total_minutes : 0,
    course: data.course,
    difficulty: data.difficulty,
    tags: data.tags,
    ingredients: data.ingredients,
    steps: data.steps,
    notes: cleanNotes(data.notes, data.steps.length),
    noRecipe: !data.has_recipe || data.ingredients.length < 2,
  };
  return { recipe, cost };
}

/** Difficulty and tags for a recipe that is already a card. */
export async function aiTags(recipe, apiKey) {
  const card = [
    recipe.title,
    recipe.totalMinutes ? `${recipe.totalMinutes} min` : "",
    recipe.ingredients.map((i) => `${i.qty} ${i.name}`.trim()).join("\n"),
    recipe.steps.join("\n"),
  ];
  const { data, cost } = await ask(apiKey, `You sort recipe cards for a home cook.\n\n${TAG_RULES}`, TAG_SCHEMA, card.filter(Boolean).join("\n\n"));
  return { ...data, cost };
}
