import { db } from "./db.js";
import { parseCaption, findDurations } from "./parse.js";
import { aiParse, aiTags, COURSES, DIFFICULTIES, TAGS } from "./ai.js";
import { normalizeIngredient, sortIngredients, blockOf, isStaple } from "./ingredients.js";

// ---------- Small helpers ----------

const $ = (sel, root = document) => root.querySelector(sel);
const app = $("#app");

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const ICON = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  reset: '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2h5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>',
  redo: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M16 4.5a3 3 0 0 1 0 6M21 20c0-2.6-1.6-4.6-4-5.3"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

const COURSE_LABEL = { main: "Main", starter: "Starter", dessert: "Dessert", side: "Side", breakfast: "Breakfast", snack: "Snack", drink: "Drink", sauce: "Sauce" };
const DIFFICULTY_LABEL = { easy: "Easy", medium: "Medium", hard: "Hard" };
const TAG_LABEL = { "one-pot": "One pot", few: "Few items", "make-ahead": "Make ahead", "no-cook": "No cook", freezer: "Freezer", light: "Light", guests: "Guests", vegetarian: "Veggie", vegan: "Vegan" };
const RETIRED_TAGS = ["air-fryer", "quick", "oven", "stovetop", "resting"];
const FEW_INGREDIENTS = 6;

/** 45 -> "45 min", 90 -> "1 h 30" */
function formatMinutes(m) {
  if (!m) return "";
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return h ? `${h} h${rest ? " " + String(rest).padStart(2, "0") : ""}` : `${m} min`;
}

/** "45", "1h30", "1 h 30", "90 min" -> minutes */
function parseMinutes(text) {
  const t = String(text || "").trim();
  if (/^\d+$/.test(t)) return +t;
  const hm = t.match(/^(\d+)\s*h\s*(\d+)?/i);
  if (hm) return +hm[1] * 60 + (+hm[2] || 0);
  return Math.round(findDurations(t).reduce((n, d) => n + d.seconds, 0) / 60);
}

const settings = {
  get workerUrl() { return localStorage.getItem("workerUrl") || ""; },
  set workerUrl(v) { localStorage.setItem("workerUrl", v.trim().replace(/\/+$/, "")); },
  get apiKey() { return localStorage.getItem("apiKey") || ""; },
  get credit() { return parseFloat(localStorage.getItem("aiCredit")) || 0; },
  set credit(v) { localStorage.setItem("aiCredit", String(parseFloat(String(v).replace(",", ".")) || "")); },
  set apiKey(v) { localStorage.setItem("apiKey", v.trim()); },
};

let toastTimer;
function toast(msg, undo) {
  const el = $("#toast");
  el.textContent = msg;
  if (undo) {
    const button = document.createElement("button");
    button.textContent = "Undo";
    button.onclick = () => {
      hide();
      undo();
    };
    el.append(button);
  }
  const hide = () => {
    el.classList.remove("show");
    el.querySelector("button")?.remove();
  };
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, undo ? 6000 : 2600);
}

// ---------- State ----------

let recipes = [];
const filter = { q: "", chip: "" };
const byId = (id) => recipes.find((r) => r.id === id);

async function save(recipe) {
  recipe.updatedAt = Date.now();
  if (!byId(recipe.id)) recipes.unshift(recipe);
  await db.put(recipe);
}

// ---------- Router ----------

// True when the current page was opened from the home list, so "back" can pop history.
let fromHome = false;
let lastView = "";

function route() {
  const [, view, id, sub] = location.hash.split("/");
  const viewKey = view === "r" ? "detail" : "home";
  const editing = editingId && byId(editingId);
  if (editing && !(view === "r" && id === editingId)) finishEdit(editing);
  if (view === "r" && sub === "edit") editingId = id;
  if (viewKey === "detail" && lastView === "home") fromHome = true;
  if (viewKey === "home") fromHome = false;
  lastView = viewKey;
  releaseWakeLock();
  if (view === "r" && byId(id)) renderDetail(byId(id));
  else renderHome();
}
window.addEventListener("hashchange", () => {
  closeSheet();
  route();
  window.scrollTo(0, 0);
});

// ---------- Home ----------

function cardHtml(r) {
  const img = r.image ? `<img src="${r.image}" alt="" loading="lazy" draggable="false" style="object-position:${r.imagePos || "50% 50%"}">` : "";
  return `<a class="card" href="#/r/${r.id}" data-id="${r.id}" draggable="false">
    <div class="card-img">${img}</div>
    <div class="card-body"><h3>${esc(r.title)}</h3></div>
  </a>`;
}

function matches(r) {
  if (filter.chip === "todo" && !r.noRecipe) return false;
  if (filter.chip === "under30" && !(r.totalMinutes > 0 && r.totalMinutes <= 30)) return false;
  if (filter.chip && !["todo", "under30"].includes(filter.chip) && r.course !== filter.chip && r.difficulty !== filter.chip && !r.tags.includes(filter.chip)) return false;
  if (!filter.q) return true;
  const hay = norm([r.title, r.author, ...r.ingredients.map((i) => i.name)].join(" "));
  return norm(filter.q).split(/\s+/).every((w) => hay.includes(w));
}

function chipsHtml() {
  const courses = COURSES.filter((c) => recipes.some((r) => r.course === c));
  const tags = allTags({ tags: [] }).filter((t) => recipes.some((r) => r.tags.includes(t)));
  const levels = DIFFICULTIES.filter((d) => recipes.some((r) => r.difficulty === d));
  const items = [["", "All"], ...courses.map((c) => [c, COURSE_LABEL[c]]), ...levels.map((d) => [d, DIFFICULTY_LABEL[d]]), ...tags.map((t) => [t, tagLabel(t)])];
  if (recipes.some((r) => r.totalMinutes > 0 && r.totalMinutes <= 30)) items.splice(1, 0, ["under30", "Under 30 min"]);
  if (recipes.some((r) => r.noRecipe)) items.push(["todo", "Needs text"]);
  if (items.length < 3) return "";
  return `<div class="chips" role="toolbar">${items
    .map(([k, label]) => `<button class="chip" data-chip="${k}" aria-pressed="${filter.chip === k}">${esc(label)}</button>`)
    .join("")}</div>`;
}

function gridHtml() {
  if (!recipes.length)
    return `<div class="empty"><p>Your collection is empty.</p><button class="primary" data-action="add">${icon("plus")}Add a recipe</button></div>`;
  const list = recipes.filter(matches);
  if (!list.length) return `<div class="empty"><p>Nothing matches.</p></div>`;
  return `<div class="grid">${list.map(cardHtml).join("")}</div>`;
}

function renderHome() {
  document.title = "Recipes";
  app.className = "";
  app.innerHTML = `<div class="page">
    <header class="top">
      <h1>Recipes</h1>
      <button class="icon-btn" data-action="settings" aria-label="Settings">${icon("sliders")}</button>
    </header>
    ${recipes.length ? `<label class="search">${icon("search")}<input type="search" id="q" placeholder="Search recipes or ingredients" value="${esc(filter.q)}" autocomplete="off"></label>` : ""}
    <div id="chips">${chipsHtml()}</div>
    <div id="list">${gridHtml()}</div>
  </div>
  ${recipes.length ? `<button class="fab" data-action="add" aria-label="Add a recipe">${icon("plus")}</button>` : ""}`;
  $("#q")?.addEventListener("input", (e) => {
    filter.q = e.target.value;
    $("#list").innerHTML = gridHtml();
  });
}

// ---------- Detail ----------

// The recipe being edited in place (null when just viewing).
let editingId = null;

function stepHtml(text) {
  let out = "";
  let pos = 0;
  for (const d of findDurations(text)) {
    out += esc(text.slice(pos, d.index));
    out += `<button class="tchip" data-sec="${d.seconds}" data-label="${esc(d.label)}">${icon("timer")}${esc(d.label)}</button>`;
    pos = d.index + d.length;
  }
  return out + esc(text.slice(pos));
}

function countHtml(n, total) {
  return `<span class="count ${n === total && total ? "full" : ""}">${n}/${total}</span>`;
}

function groupHead(ing, prev) {
  return ing.group && ing.group !== (prev?.group || "") ? `<li class="group">${esc(ing.group)}</li>` : "";
}

function metaChipsHtml(r) {
  const chips = [
    r.totalMinutes > 0 && editingId !== r.id && `<span class="chip static">${icon("clock")}${formatMinutes(r.totalMinutes)}</span>`,
    r.servings && editingId !== r.id && `<span class="chip static">${icon("users")}${esc(r.servings)}</span>`,
    r.course && `<button class="chip static" data-action="tags">${COURSE_LABEL[r.course]}</button>`,
    r.difficulty && `<button class="chip static" data-action="tags">${DIFFICULTY_LABEL[r.difficulty]}</button>`,
    ...r.tags.map((t) => `<button class="chip static" data-action="tags">${esc(tagLabel(t))}</button>`),
    `<button class="chip static add" data-action="tags" aria-label="Add a tag">${icon("plus")}</button>`,
  ].filter(Boolean);
  return chips.join("");
}

function tagEditorHtml(r) {
  const chip = (attr, value, label, on) => `<button type="button" class="chip" ${attr}="${esc(value)}" aria-pressed="${on}">${esc(label)}</button>`;
  return `<h3>Course</h3>
    <div class="chip-pick">${COURSES.map((c) => chip("data-course", c, COURSE_LABEL[c], r.course === c)).join("")}</div>
    <h3>Difficulty</h3>
    <div class="chip-pick">${DIFFICULTIES.map((d) => chip("data-difficulty", d, DIFFICULTY_LABEL[d], r.difficulty === d)).join("")}</div>
    <h3>Tags</h3>
    <div class="chip-pick">
      ${allTags(r).map((t) => chip("data-tag", t, tagLabel(t), r.tags.includes(t))).join("")}
      <span class="tag-add"><input id="new-tag" placeholder="New tag" enterkeyhint="done" autocomplete="off"><button type="button" data-action="add-tag" aria-label="Add tag">${icon("plus")}</button></span>
    </div>`;
}

function ingredientRow(r, ing, i) {
  return `<li><button class="check-row" data-ing="${i}" aria-pressed="${r.have.includes(i)}"><span class="box">${icon("check")}</span><span class="txt">${esc(ing.name)}</span>${ing.qty ? `<span class="qty">${esc(ing.qty)}</span>` : ""}</button></li>`;
}

// Recipes split into parts by their caption (dough, sauce…) keep those parts;
// the rest is shown in three untitled blocks: the base, the rest, and basics.
function ingredientsView(r) {
  if (r.ingredients.some((ing) => ing.group)) {
    const rows = r.ingredients.map((ing, i) => groupHead(ing, r.ingredients[i - 1]) + ingredientRow(r, ing, i)).join("");
    return `<ul class="checklist">${rows}</ul>`;
  }
  const blocks = [[], [], []];
  r.ingredients.forEach((ing, i) => blocks[blockOf(ing.name)].push(ingredientRow(r, ing, i)));
  return `<div class="ing-blocks">${blocks
    .map((rows, n) => (rows.length ? `<ul class="checklist block-${n}">${rows.join("")}</ul>` : ""))
    .join("")}</div>`;
}

function ingredientsEdit(r) {
  return (
    r.ingredients
      .map(
        (ing, i) =>
          `${groupHead(ing, r.ingredients[i - 1])}<li class="edit-row"><button class="del" data-action="del-ing" data-i="${i}" aria-label="Remove">${icon("x")}</button><input class="name-input" data-field="ing-name" data-i="${i}" value="${esc(ing.name)}" placeholder="Ingredient" enterkeyhint="next"><input class="qty-input" data-field="ing-qty" data-i="${i}" value="${esc(ing.qty)}" placeholder="Qty" enterkeyhint="next"></li>`
      )
      .join("") + `<li><button class="add-row" data-action="add-ing">${icon("plus")}Add ingredient</button></li>`
  );
}

// A note belongs to a step (step: its number, from 1) or to the whole recipe (step: 0).
// Notes written by hand are marked "own", so reading the recipe again keeps them.
function notesFor(r, step, html) {
  return r.notes.map((n, i) => (n.step === step ? html(n, i) : "")).join("");
}

const noteInput = (n, i) => `<textarea class="note" data-field="note" data-i="${i}" rows="1" placeholder="Note">${esc(n.text)}</textarea>`;

function notesEdit(r) {
  return (
    notesFor(r, 0, (n, i) => `<li class="note-edit">${noteInput(n, i)}<button class="del" data-action="del-note" data-i="${i}" aria-label="Remove">${icon("x")}</button></li>`) +
    `<li><button class="add-row" data-action="add-note">${icon("plus")}Add note</button></li>`
  );
}

function stepsView(r) {
  return r.steps
    .map(
      (s, i) =>
        `<li><div class="step" data-step="${i}" role="button" tabindex="0" aria-pressed="${r.done.includes(i)}"><span class="num"><span>${i + 1}</span>${icon("check")}</span><div class="step-body"><p>${stepHtml(s)}</p>${notesFor(r, i + 1, (n) => `<p class="note">${esc(n.text)}</p>`)}</div></div></li>`
    )
    .join("");
}

function stepsEdit(r) {
  return (
    r.steps
      .map(
        (s, i) =>
          `<li><div class="step editing"><span class="num"><span>${i + 1}</span></span><div class="step-body"><textarea data-field="step" data-i="${i}" rows="1" placeholder="Describe this step">${esc(s)}</textarea>${notesFor(r, i + 1, noteInput)}</div><button class="del" data-action="del-step" data-i="${i}" aria-label="Remove">${icon("x")}</button></div></li>`
      )
      .join("") + `<li><button class="add-row card-like" data-action="add-step">${icon("plus")}Add step</button></li>`
  );
}

function renderDetail(r) {
  r.notes ||= []; // recipes saved before notes existed
  const editing = editingId === r.id;
  document.title = r.title;
  const choices = imageChoices(r);
  // The picture is swipeable on the recipe page; a recipe without any picture only
  // shows the picker (with its "Choose a photo" slide) while editing.
  const picker = editing || choices.length > 0;
  app.className = picker ? "" : "no-hero";
  const hasLists = r.ingredients.length || r.steps.length;

  app.innerHTML = `
    <div class="hero">
      ${picker ? pickerHtml(r, choices) : ""}
      <div class="hero-bar">
        <button class="glass" data-action="home" aria-label="Back">${icon("back")}</button>
        <div>
          ${
            editing
              ? `<button class="glass pill" data-action="done-edit">${icon("check")}Done</button>`
              : `<button class="glass" data-action="edit" aria-label="Edit">${icon("edit")}</button>`
          }
          <button class="glass" data-action="more" aria-label="More">${icon("more")}</button>
        </div>
      </div>
    </div>
    <article class="content ${editing ? "is-editing" : ""}">
      ${editing ? `<textarea class="edit-title" data-field="title" rows="1" placeholder="Recipe name">${esc(r.title)}</textarea>` : `<h1>${esc(r.title)}</h1>`}
      <div class="byline">
        ${r.sourceUrl ? `<a href="${esc(r.sourceUrl)}" target="_blank" rel="noopener">${r.author ? "@" + esc(r.author) : "Instagram"}</a>` : r.author ? "@" + esc(r.author) : ""}
      </div>
      ${
        editing
          ? `<div class="row-2 meta-edit">
               <label class="servings-edit">${icon("clock")}<input data-field="time" value="${esc(formatMinutes(r.totalMinutes))}" placeholder="Total time" inputmode="text"></label>
               <label class="servings-edit">${icon("users")}<input data-field="servings" value="${esc(r.servings)}" placeholder="Servings"></label>
             </div>
             <div class="meta-chips">${metaChipsHtml(r)}</div>`
          : `<div class="meta-chips">${metaChipsHtml(r)}</div>`
      }
      ${
        r.noRecipe && !editing
          ? `<div class="banner"><strong>No recipe text found</strong>This reel’s caption doesn’t contain the recipe. It may only be in the video.<br><button data-action="edit">Add it by hand</button></div>`
          : ""
      }
      ${
        r.ingredients.length || editing
          ? `<div class="sec-head"><h2>Ingredients</h2><span id="ing-count">${editing ? "" : countHtml(r.have.length, r.ingredients.length)}</span></div>
             ${editing ? `<ul class="checklist">${ingredientsEdit(r)}</ul>` : ingredientsView(r)}`
          : ""
      }
      ${
        r.steps.length || editing
          ? `<div class="sec-head"><h2>Steps</h2><span id="step-count">${editing ? "" : countHtml(r.done.length, r.steps.length)}</span></div>
             <ol class="steps">${editing ? stepsEdit(r) : stepsView(r)}</ol>`
          : ""
      }
      ${
        editing || r.notes.some((n) => !n.step)
          ? `<div class="sec-head"><h2>Notes</h2></div>
             <ul class="notes">${editing ? notesEdit(r) : notesFor(r, 0, (n) => `<li>${esc(n.text)}</li>`)}</ul>`
          : ""
      }
      ${hasLists && !editing ? `<button class="ghost-btn" data-action="reset">${icon("reset")}Reset checklist</button>` : ""}
      ${editing && r.caption ? `<details class="caption"><summary>Original caption</summary><pre>${esc(r.caption)}</pre></details>` : ""}
    </article>`;
  app.dataset.id = r.id;
  app.querySelectorAll("textarea").forEach(autosize);
  if (picker) mountPicker(r, choices);
  requestWakeLock();
}

// ---------- Picture picker ----------
// Swipe between the reel's cover, screenshots of the reel, and photos picked from the
// phone. Picking a video (the reel saved or screen-recorded) adds screenshots of it.
// The slide in view is the picture.

function imageChoices(r) {
  const center = "50% 50%";
  const cover = r.cover || (r.photos?.includes(r.image) ? "" : r.image);
  const list = [];
  if (cover) {
    list.push({ src: cover, pos: center });
  }
  for (const src of [...(r.frames || []), ...(r.photos || [])]) list.push({ src, pos: center });
  return list;
}

function pickerHtml(r, choices) {
  const slides = choices.map((c) => `<div class="slide"><img src="${c.src}" alt="" style="object-position:${c.pos}"></div>`).join("");
  const dots = choices.length ? `<div class="dots">${choices.map(() => "<i></i>").join("")}<i class="add"></i></div>` : "";
  return `<div class="slides" id="slides">${slides}
      <label class="slide add-photo">${icon("image")}<span>Choose a photo or video</span><input type="file" accept="image/*,video/*" id="photo-input" hidden></label>
    </div>${dots}`;
}

function mountPicker(r, choices) {
  const slides = $("#slides");
  if (!slides) return;
  let index = Math.max(0, choices.findIndex((c) => c.src === r.image && c.pos === (r.imagePos || "50% 50%")));
  if (!choices.length) index = 0;
  const paintDots = (i) => app.querySelectorAll(".dots i").forEach((d, n) => d.classList.toggle("on", n === i));
  requestAnimationFrame(() => {
    slides.scrollLeft = index * slides.clientWidth;
    paintDots(index);
  });
  let t;
  slides.addEventListener("scroll", () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const i = Math.round(slides.scrollLeft / slides.clientWidth);
      paintDots(i);
      const c = choices[i];
      if (c && (c.src !== r.image || c.pos !== r.imagePos)) {
        r.image = c.src;
        r.imagePos = c.pos;
        saveSoon(r);
      }
    }, 120);
  });
  $("#photo-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    r.cover ??= r.image || "";
    if (file.type.startsWith("video/")) {
      toast("Taking screenshots…");
      const url = URL.createObjectURL(file);
      const frames = await videoFrames(url, [0.1, 0.3, 0.5, 0.7, 0.9]).catch(() => []);
      URL.revokeObjectURL(url);
      if (!frames.length) return toast("Couldn’t read that video");
      r.frames = [...(r.frames || []), ...frames];
      r.image = frames[0];
    } else {
      const src = await imageToDataUrl(file).catch(() => "");
      if (!src) return toast("Couldn’t open that photo");
      r.photos = [...(r.photos || []), src];
      r.image = src;
    }
    r.imagePos = "50% 50%";
    saveSoon(r);
    renderDetail(r);
  });
}

function autosize(el) {
  el.style.height = "auto";
  el.style.height = el.scrollHeight + "px";
}

function toggle(r, key, index, el) {
  const list = r[key];
  const at = list.indexOf(index);
  if (at >= 0) list.splice(at, 1);
  else list.push(index);
  el.setAttribute("aria-pressed", String(at < 0));
  if (key === "have") $("#ing-count").innerHTML = countHtml(r.have.length, r.ingredients.length);
  else $("#step-count").innerHTML = countHtml(r.done.length, r.steps.length);
  if (navigator.vibrate) navigator.vibrate(8);
  save(r);
}

async function resetChecks(r) {
  r.have = [];
  r.done = [];
  await save(r);
  renderDetail(r);
  toast("Checklist reset");
}

// Keep the screen on while a recipe is open.
let wakeLock = null;
async function requestWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request("screen");
  } catch {
    wakeLock = null;
  }
}
function releaseWakeLock() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && location.hash.startsWith("#/r/")) requestWakeLock();
  if (document.visibilityState === "visible") tickTimers();
});

// ---------- Editing in place ----------

let saveTimer;
function saveSoon(r) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(r), 400);
}

// Remove index i from a list of checked indices, shifting the ones after it.
const dropIndex = (list, i) => list.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x));

// Remove step i; its notes stay, as notes on the whole recipe.
function removeStep(r, i) {
  r.steps.splice(i, 1);
  r.done = dropIndex(r.done, i);
  for (const n of r.notes) {
    if (n.step === i + 1) n.step = 0;
    else if (n.step > i + 1) n.step--;
  }
}

function startEdit(r) {
  editingId = r.id;
  renderDetail(r);
}

function finishEdit(r) {
  for (let i = r.ingredients.length - 1; i >= 0; i--) {
    const ing = r.ingredients[i];
    if (!ing.name.trim() && !ing.qty.trim()) {
      r.ingredients.splice(i, 1);
      r.have = dropIndex(r.have, i);
    } else if (!ing.name.trim()) {
      r.ingredients[i] = { ...ing, name: ing.qty, qty: "" };
    }
  }
  r.ingredients = r.ingredients.map(normalizeIngredient);
  for (let i = r.steps.length - 1; i >= 0; i--) {
    r.steps[i] = r.steps[i].trim();
    if (!r.steps[i]) removeStep(r, i);
  }
  r.notes = r.notes.map((n) => ({ ...n, text: n.text.trim() })).filter((n) => n.text);
  r.title = r.title.trim() || "Untitled recipe";
  r.servings = r.servings.trim();
  r.noRecipe = !r.ingredients.length && !r.steps.length;
  editingId = null;
  clearTimeout(saveTimer);
  save(r);
}

function onEditInput(r, el) {
  const i = +el.dataset.i;
  const field = el.dataset.field;
  if (field === "title") r.title = el.value;
  if (field === "servings") r.servings = el.value;
  if (field === "time") r.totalMinutes = parseMinutes(el.value);
  if (field === "ing-name") r.ingredients[i].name = el.value;
  if (field === "ing-qty") r.ingredients[i].qty = el.value;
  if (field === "step") r.steps[i] = el.value;
  if (field === "note") r.notes[i].text = el.value;
  if (el.tagName === "TEXTAREA") autosize(el);
  saveSoon(r);
}

function addIngredient(r) {
  r.ingredients.push({ qty: "", name: "", group: r.ingredients.at(-1)?.group || "" });
  renderDetail(r);
  $(`[data-field="ing-name"][data-i="${r.ingredients.length - 1}"]`)?.focus();
}

function addStep(r) {
  r.steps.push("");
  renderDetail(r);
  $(`[data-field="step"][data-i="${r.steps.length - 1}"]`)?.focus();
}

function addNote(r) {
  r.notes.push({ step: 0, text: "", own: true });
  renderDetail(r);
  $(`[data-field="note"][data-i="${r.notes.length - 1}"]`)?.focus();
}

// ---------- Tags ----------

const tagLabel = (t) => TAG_LABEL[t] || t;

// Preset tags first, then custom tags used by any recipe.
function allTags(r) {
  const custom = new Set();
  for (const x of [...recipes, r]) for (const t of x.tags) if (!TAGS.includes(t)) custom.add(t);
  return [...TAGS, ...[...custom].sort((a, b) => a.localeCompare(b))];
}

function refreshTags(r) {
  save(r);
  const sheet = $("#sheet-tags");
  if (sheet) sheet.innerHTML = tagEditorHtml(r);
  const row = $(".meta-chips");
  if (row) row.innerHTML = metaChipsHtml(r);
}

function addTag(r) {
  const input = $("#new-tag");
  const value = input?.value.trim().replace(/\s+/g, " ");
  if (!value) return input?.focus();
  const known = allTags(r).find((t) => t.toLowerCase() === value.toLowerCase() || tagLabel(t).toLowerCase() === value.toLowerCase());
  const tag = known || value;
  if (!r.tags.includes(tag)) r.tags.push(tag);
  refreshTags(r);
  $("#new-tag")?.focus();
}

function openTagSheet(r) {
  openSheet(
    `<div class="tag-editor" id="sheet-tags">${tagEditorHtml(r)}</div>
     <button class="primary" data-action="close-sheet" style="margin-top:22px">Done</button>`
  );
}

// ---------- Ingredient order ----------

/** Normalise, drop salt/pepper/oil staples, then sort by kind and amount, remapping the checked items. */
function tidyIngredients(r) {
  const kept = r.ingredients.map(normalizeIngredient).map((ing, index) => ({ ing, index })).filter(({ ing }) => !isStaple(ing, r.course));
  const sorted = sortIngredients(kept.map((k) => k.ing));
  const moved = new Map(sorted.map((k, n) => [kept[k.index].index, n]));
  r.have = (r.have || []).map((i) => moved.get(i)).filter((i) => i != null);
  r.ingredients = sorted.map((k) => k.ing);
  return tidyTags(r);
}

/** Drop retired tags and add "few" when the list is short. */
function tidyTags(r) {
  const few = r.ingredients.length > 0 && r.ingredients.length <= FEW_INGREDIENTS;
  const tags = (r.tags || []).filter((t) => !RETIRED_TAGS.includes(t));
  r.tags = [...new Set(few ? [...tags, "few"] : tags)];
  r.v = 4;
  return r;
}

/** Bring a recipe saved by an older version up to date. Returns null when there is nothing to do. */
function migrate(r) {
  const v = r.v || 1;
  return v < 3 ? tidyIngredients(r) : v < 4 ? tidyTags(r) : null;
}

/** Ask the AI for the difficulty and tags of the recipes saved without a difficulty. Tags already set stay. */
const untagged = () => recipes.filter((r) => !r.difficulty && r.steps.length);
async function tagOlder(button) {
  const list = untagged();
  const queue = [...list];
  let done = 0;
  let failed = null;
  let total = 0;
  button.disabled = true;
  const progress = () => (button.textContent = `Tagging ${done} of ${list.length}…`);
  progress();
  const work = async () => {
    for (let r; !failed && (r = queue.shift()); ) {
      try {
        const { difficulty, tags, cost } = await aiTags(r, settings.apiKey);
        recordCost(r, cost);
        total += cost.reading + cost.writing;
        if (byId(r.id) !== r) continue; // deleted meanwhile
        r.difficulty = difficulty;
        r.tags = [...new Set([...r.tags, ...tags])];
        await save(r);
        done++;
        progress();
      } catch (err) {
        failed = err;
      }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  if (!location.hash.startsWith("#/r/")) renderHome();
  if (button.isConnected) openSettings();
  toast(failed ? `Stopped after ${done}: ${failed.message}` : `${done} recipe${done === 1 ? "" : "s"} tagged for ${money(total)}`);
}

// ---------- Sheets ----------

function openSheet(html, onMount) {
  closeSheet(true);
  const root = $("#sheet-root");
  root.innerHTML = `<div class="backdrop" data-action="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grabber"></div>${html}</div>`;
  onMount?.(root);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("sheet-open")));
}
function closeSheet(instant) {
  const root = $("#sheet-root");
  if (!root.innerHTML) return;
  root.classList.remove("sheet-open");
  if (instant) root.innerHTML = "";
  else setTimeout(() => !root.classList.contains("sheet-open") && (root.innerHTML = ""), 280);
}

function openAdd(prefill = "", autoStart = false) {
  openSheet(
    `<h2>Add a recipe</h2>
    <div class="field input-row">
      <input class="input" id="add-url" type="url" inputmode="url" placeholder="https://www.instagram.com/reel/…" value="${esc(prefill)}">
      ${navigator.clipboard?.readText ? `<button class="sq" data-action="paste">Paste</button>` : ""}
    </div>
    <div id="text-wrap" hidden><label class="field"><span>Caption text</span><textarea class="input" id="add-text" placeholder="Paste the recipe text here"></textarea></label></div>
    <button class="primary" data-action="do-import">Import</button>
    <button class="secondary" data-action="take-photo" style="margin-top:8px">${icon("camera")}Photo of a recipe</button>
    ${PAGE_INPUT}
    <button class="link-btn" data-action="show-text">No link? Paste the text instead</button>
    <div class="status" id="add-status"></div>`,
    () => {
      const input = $("#add-url");
      $("#page-input").addEventListener("change", (e) => addPages(e.target, { pages: [] }));
      input.addEventListener("keydown", (e) => e.key === "Enter" && doImport());
      if (autoStart) doImport();
      else if (!prefill) setTimeout(() => input.focus(), 300);
    }
  );
}

function setStatus(msg, kind = "") {
  const el = $("#add-status");
  if (!el) return;
  el.className = `status ${kind}`;
  el.innerHTML = kind === "busy" ? `<span class="spinner"></span>${esc(msg)}` : esc(msg);
}

let importing = false;
async function doImport() {
  if (importing) return;
  const url = $("#add-url")?.value.trim() || "";
  const pasted = $("#add-text")?.value.trim() || "";
  if (!url && !pasted) return setStatus("Paste a reel link first.", "error");

  importing = true;
  const btn = $('[data-action="do-import"]');
  if (btn) btn.disabled = true;
  try {
    let post = { url: "", shortcode: "", author: "", caption: pasted, image: "" };
    if (url) {
      const code = url.match(/instagram\.com\/(?:[\w.]+\/)?(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/)?.[1];
      if (!code) throw new Error("That doesn’t look like an Instagram reel link.");
      const existing = recipes.find((r) => r.shortcode === code);
      if (existing) {
        closeSheet();
        location.hash = `#/r/${existing.id}`;
        return toast("Already in your collection");
      }
      if (!settings.workerUrl) throw new Error("Add your Worker URL in Settings first.");
      setStatus("Fetching the reel…", "busy");
      const res = await fetch(`${settings.workerUrl}/?url=${encodeURIComponent(url)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Worker error ${res.status}`);
      post = { ...data, caption: pasted || data.caption };
      if (data.image) {
        setStatus("Saving the picture…", "busy");
        post.image = await imageToDataUrl(data.image).catch(() => "");
      }
      if (data.video) {
        setStatus("Taking screenshots…", "busy");
        post.frames = await videoFrames(data.video).catch(() => []);
      }
    }

    let parsed;
    let parser = "basic";
    let aiCost = null;
    if (post.caption && settings.apiKey) {
      setStatus("Reading the recipe with AI…", "busy");
      try {
        ({ recipe: parsed, cost: aiCost } = await aiParse({ caption: post.caption }, settings.apiKey));
        parser = "ai";
      } catch (err) {
        console.warn(err);
        toast("AI failed, used the basic reader");
      }
    }
    parsed ??= parseCaption(post.caption);
    if (!post.caption) parsed.title = post.author ? `Reel by @${post.author}` : "Untitled recipe";
    await addRecipe(post, parsed, parser, aiCost);
  } catch (err) {
    setStatus(err.message || String(err), "error");
  } finally {
    importing = false;
    if (btn) btn.disabled = false;
  }
}

/** Save a freshly read recipe and open it. */
async function addRecipe(post, parsed, parser, aiCost) {
  const tidy = tidyIngredients({ ingredients: parsed.ingredients, course: parsed.course, tags: parsed.tags });
  const recipe = {
    id: uid(),
    shortcode: post.shortcode || "",
    sourceUrl: post.url || "",
    author: post.author || "",
    caption: post.caption || "",
    pages: post.pages || [],
    image: post.image || "",
    cover: post.image || "",
    frames: post.frames || [],
    photos: [],
    difficulty: "",
    notes: [],
    imagePos: "50% 50%",
    createdAt: Date.now(),
    parser,
    ...parsed,
    ingredients: tidy.ingredients,
    tags: tidy.tags,
    have: [],
    done: [],
    v: 4,
  };
  if (aiCost) {
    recordCost(recipe, aiCost);
    toast(`Read with AI for ${money(aiCost.reading + aiCost.writing)}`);
  }
  await save(recipe);
  closeSheet();
  location.hash = `#/r/${recipe.id}`;
}

// ---------- Recipe from a photo ----------
// Photograph the page, frame the dish on it (or keep no picture), then Claude reads the page.
// The pages stay with the recipe, so it can be read or cropped again.

const PAGE_INPUT = `<input type="file" accept="image/*" multiple id="page-input" hidden>`;
const PAGE_SIZE = 2000; // long edge in pixels: small print stays readable
const MIN_CROP = 0.08;

// The photo being cropped: { pages, page: index in view, rect: fractions of that page, recipe: set when cropping again }
let shot = null;

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

async function addPages(input, from) {
  const files = [...input.files];
  input.value = "";
  if (!files.length || importing) return;
  setStatus("Opening the photo…", "busy");
  const added = [];
  try {
    for (const file of files) {
      const bitmap = await createImageBitmap(file);
      const { width, height } = bitmap;
      added.push(toDataUrl(bitmap, width, height, PAGE_SIZE * Math.min(1, width / height)));
      bitmap.close();
    }
  } catch {
    return setStatus("Couldn’t open that photo.", "error");
  }
  if (!$("#page-input")) return; // the sheet was closed meanwhile
  openCrop({ pages: [...from.pages, ...added], page: from.pages.length });
}

function openCrop({ pages, page = 0, recipe = null }) {
  shot = { pages, page, recipe };
  openSheet(
    `<h2>Crop a picture</h2>
    <div class="crop"><div class="crop-stage" id="crop-stage"><img alt="" draggable="false"><div class="crop-box">${["nw", "ne", "sw", "se"].map((c) => `<i data-corner="${c}"></i>`).join("")}</div></div></div>
    ${pages.length > 1 ? `<div class="pages">${pages.map((src, i) => `<button data-action="crop-page" data-i="${i}" aria-label="Page ${i + 1}"><img src="${src}" alt=""></button>`).join("")}</div>` : ""}
    ${
      recipe
        ? `<button class="primary" data-action="crop-use">Use picture</button>`
        : `<div class="row-2">
             <button class="secondary" data-action="crop-none">No picture</button>
             <button class="primary" data-action="crop-use">Use picture</button>
           </div>
           <button class="link-btn" data-action="pick-page">Add another page</button>
           ${PAGE_INPUT}`
    }
    <div class="status" id="add-status"></div>`,
    () => {
      $("#page-input")?.addEventListener("change", (e) => addPages(e.target, shot));
      $("#crop-stage").addEventListener("pointerdown", dragCrop);
      showPage(page);
    }
  );
}

function showPage(i) {
  shot.page = i;
  shot.rect = { x: 0.1, y: 0.08, w: 0.8, h: 0.42 };
  $("#crop-stage img").src = shot.pages[i];
  document.querySelectorAll(".pages button").forEach((b, n) => b.setAttribute("aria-pressed", String(n === i)));
  paintCrop();
}

function paintCrop() {
  const { x, y, w, h } = shot.rect;
  Object.assign($(".crop-box").style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
}

// Drag a corner to resize, the frame to move it, or anywhere else to draw a new one.
function dragCrop(e) {
  if (!e.isPrimary || importing) return;
  e.preventDefault();
  const stage = e.currentTarget;
  const bounds = stage.getBoundingClientRect();
  const at = (ev) => [(ev.clientX - bounds.left) / bounds.width, (ev.clientY - bounds.top) / bounds.height];
  const [x0, y0] = at(e);
  const from = shot.rect;
  const corner = e.target.dataset.corner;
  const moving = !corner && e.target.closest(".crop-box");
  // While resizing, the opposite corner stays put.
  const fixX = corner ? from.x + (corner.includes("w") ? from.w : 0) : x0;
  const fixY = corner ? from.y + (corner.includes("n") ? from.h : 0) : y0;
  const startX = corner ? from.x + (corner.includes("e") ? from.w : 0) : x0;
  const startY = corner ? from.y + (corner.includes("s") ? from.h : 0) : y0;
  const span = (fixed, to) => {
    const end = clamp(to, 0, 1);
    const size = Math.max(MIN_CROP, Math.abs(end - fixed));
    return [clamp(end < fixed ? fixed - size : fixed, 0, 1 - size), size];
  };

  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const [px, py] = at(ev);
    const dx = px - x0;
    const dy = py - y0;
    if (moving) {
      shot.rect = { ...from, x: clamp(from.x + dx, 0, 1 - from.w), y: clamp(from.y + dy, 0, 1 - from.h) };
    } else {
      if (!corner && Math.hypot(dx, dy) < 0.03) return; // a tap, not a drag
      const [x, w] = span(fixX, startX + dx);
      const [y, h] = span(fixY, startY + dy);
      shot.rect = { x, y, w, h };
    }
    paintCrop();
  };
  const end = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    stage.removeEventListener("pointermove", move);
    stage.removeEventListener("pointerup", end);
    stage.removeEventListener("pointercancel", end);
  };
  stage.setPointerCapture(e.pointerId);
  stage.addEventListener("pointermove", move);
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
}

async function croppedPicture() {
  const { x, y, w, h } = shot.rect;
  const page = await createImageBitmap(await (await fetch(shot.pages[shot.page])).blob());
  const size = [Math.round(page.width * w), Math.round(page.height * h)];
  const part = await createImageBitmap(page, Math.round(page.width * x), Math.round(page.height * y), ...size);
  return toDataUrl(part, ...size);
}

async function finishCrop(withPicture) {
  if (importing) return;
  const { pages, recipe } = shot;
  const buttons = document.querySelectorAll(".sheet button");
  importing = true;
  buttons.forEach((b) => (b.disabled = true));
  try {
    const image = withPicture ? await croppedPicture() : "";
    if (recipe) {
      recipe.cover ??= recipe.image || "";
      recipe.photos = [...(recipe.photos || []), image];
      recipe.image = image;
      recipe.imagePos = "50% 50%";
      await save(recipe);
      closeSheet();
      return renderDetail(recipe);
    }
    setStatus("Reading the recipe with AI…", "busy");
    const { recipe: parsed, cost } = await readPages(pages);
    await addRecipe({ pages, image }, parsed, "ai", cost);
  } catch (err) {
    setStatus(err.message || String(err), "error");
  } finally {
    importing = false;
    buttons.forEach((b) => (b.disabled = false));
  }
}

async function readPages(pages) {
  const { recipe, cost } = await aiParse({ pages }, settings.apiKey);
  if (!recipe.ingredients.length && !recipe.steps.length) {
    recordCost({ id: "", title: "" }, cost);
    throw new Error("No recipe found in that photo.");
  }
  return { recipe: { ...recipe, noRecipe: false }, cost };
}

// Pictures are shrunk (to 900px wide unless told otherwise) and kept as data URLs.
function toDataUrl(source, width, height, maxWidth = 900) {
  const scale = Math.min(1, maxWidth / width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

async function imageToDataUrl(src) {
  const bitmap = await createImageBitmap(src instanceof Blob ? src : await (await fetch(src)).blob());
  return toDataUrl(bitmap, bitmap.width, bitmap.height);
}

// Screenshots spread across the reel: near the start, the middle and near the end.
function videoFrames(src, at = [0.15, 0.5, 0.85]) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    const frames = [];
    let i = 0;
    const done = () => {
      clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      frames.length ? resolve(frames) : reject(new Error("No frames"));
    };
    const timer = setTimeout(done, 20000);
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.onerror = done;
    // iOS only paints frames after playback has started once.
    v.onloadedmetadata = () =>
      Promise.resolve(v.play())
        .catch(() => {})
        .then(() => {
          v.pause();
          v.currentTime = v.duration * at[0];
        });
    v.onseeked = () => {
      try {
        frames.push(toDataUrl(v, v.videoWidth, v.videoHeight));
      } catch {
        return done();
      }
      if (++i < at.length) v.currentTime = v.duration * at[i];
      else done();
    };
    v.src = src;
  });
}

// ---------- AI spending ----------
// Each AI read is logged on this device with its cost, so Settings can show totals.

const spending = {
  list() {
    try {
      return JSON.parse(localStorage.getItem("aiSpend") || "[]");
    } catch {
      return [];
    }
  },
  add(entry) {
    localStorage.setItem("aiSpend", JSON.stringify([...this.list(), entry]));
  },
};

const money = (x) => (!x ? "$0" : x < 0.01 ? `$${Number(x.toPrecision(2))}` : `$${x.toFixed(2)}`);

function recordCost(r, cost) {
  spending.add({ t: Date.now(), id: r.id, title: r.title, reading: cost.reading, writing: cost.writing });
  r.aiCost = (r.aiCost || 0) + cost.reading + cost.writing;
}

function spendingHtml() {
  const list = spending.list();
  const sum = (items, key) => items.reduce((n, e) => n + (key ? e[key] : e.reading + e.writing), 0);
  const month = new Date();
  month.setDate(1);
  month.setHours(0, 0, 0, 0);
  const total = sum(list);
  const rows = [
    ["Reads", String(list.length)],
    ["Reading captions and photos", money(sum(list, "reading"))],
    ["Writing the recipes", money(sum(list, "writing"))],
    ["This month", money(sum(list.filter((e) => e.t >= month.getTime())))],
    ["Total", money(total)],
  ];
  if (settings.credit) rows.push(["Credit left", `$${Number(Math.max(0, settings.credit - total).toFixed(4))}`]);
  return `<dl class="stats">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
}

async function reparseWithAi(r) {
  if (!settings.apiKey) return toast("Add an API key in Settings first");
  if (!r.caption && !r.pages?.length) return toast("Nothing to read");
  openSheet(`<h2>Re-read with AI</h2><div class="status" id="add-status"></div>`);
  setStatus("Reading the recipe with AI…", "busy");
  try {
    const { recipe: parsed, cost } = r.pages?.length ? await readPages(r.pages) : await aiParse({ caption: r.caption }, settings.apiKey);
    const own = (r.notes || []).filter((n) => n.own);
    Object.assign(r, parsed, { notes: [...parsed.notes, ...own], parser: "ai", have: [], done: [] });
    tidyIngredients(r);
    recordCost(r, cost);
    await save(r);
    closeSheet();
    renderDetail(r);
    toast(`Recipe updated for ${money(cost.reading + cost.writing)}`);
  } catch (err) {
    setStatus(err.message || String(err), "error");
  }
}

function openMore(r) {
  openSheet(`<div class="menu">
      ${r.ingredients.length || r.steps.length ? `<button data-action="reset">${icon("reset")}Reset checklist</button>` : ""}
      ${r.pages?.length ? `<button data-action="crop-again">${icon("crop")}Crop a picture</button>` : ""}
      ${r.caption || r.pages?.length ? `<button data-action="reparse">${icon("redo")}Re-read with AI</button>` : ""}
      ${r.sourceUrl ? `<a href="${esc(r.sourceUrl)}" target="_blank" rel="noopener">${icon("external")}Open reel on Instagram</a>` : ""}
      <button class="danger" data-action="delete" data-id="${r.id}">${icon("trash")}Delete recipe</button>
    </div>
    ${r.aiCost ? `<p class="menu-note">AI cost for this recipe: ${money(r.aiCost)}</p>` : ""}`);
}

// Holding a card on the home page (or right-clicking it).
function openCardMenu(r) {
  openSheet(`<h2>${esc(r.title)}</h2><div class="menu"><button class="danger" data-action="delete" data-id="${r.id}">${icon("trash")}Delete recipe</button></div>`);
}

async function deleteRecipe(r) {
  clearTimeout(saveTimer); // a pending save would bring it back
  if (editingId === r.id) editingId = null;
  recipes = recipes.filter((x) => x !== r);
  if (filter.chip && !recipes.some(matches)) filter.chip = "";
  closeSheet();
  if (location.hash.startsWith("#/r/")) location.replace("#/");
  else refreshHome();
  await db.remove(r.id);
  toast("Recipe deleted", async () => {
    recipes = [...recipes, r].sort((a, b) => b.createdAt - a.createdAt);
    if (!location.hash.startsWith("#/r/")) refreshHome();
    await db.put(r);
  });
}

function refreshHome() {
  const y = window.scrollY;
  renderHome();
  window.scrollTo(0, y);
}

function openSettings() {
  openSheet(
    `<h2>Settings</h2>
    <label class="field"><span>Worker URL</span><input class="input" id="s-worker" type="url" placeholder="https://recipes-relay.you.workers.dev" value="${esc(settings.workerUrl)}"></label>
    <label class="field"><span>Anthropic API key</span><input class="input" id="s-key" type="password" placeholder="sk-ant-…" value="${esc(settings.apiKey)}" autocomplete="off"><small>Optional. Reads photos and cleans up recipes with Claude Haiku.</small></label>
    <label class="field"><span>Credit bought</span><input class="input" id="s-credit" inputmode="decimal" placeholder="5.00" value="${settings.credit || ""}"><small>Credit left counts AI reads made in this app.</small></label>
    <button class="primary" data-action="save-settings">Save</button>
    <div class="divider"></div>
    <h3>AI spending</h3>
    ${spendingHtml()}
    ${settings.apiKey && untagged().length ? `<button class="secondary" data-action="tag-older" style="margin-top:12px">Tag ${untagged().length} older recipe${untagged().length === 1 ? "" : "s"}</button>` : ""}
    <div class="divider"></div>
    <h3>Backup</h3>
    <div class="row-2">
      <button class="secondary" data-action="export">${icon("download")}Export</button>
      <button class="secondary" data-action="import-file">${icon("upload")}Import</button>
    </div>
    <input type="file" id="import-input" accept="application/json,.json" hidden>`,
    (root) => $("#import-input", root).addEventListener("change", importBackup)
  );
}

function exportBackup() {
  const blob = new Blob([JSON.stringify({ app: "recipes", version: 1, recipes }, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `recipes-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importBackup(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.recipes;
    let added = 0;
    for (const r of list) {
      if (!r?.id || !Array.isArray(r.ingredients) || byId(r.id)) continue;
      migrate(r);
      await db.put(r);
      recipes.push(r);
      added++;
    }
    recipes.sort((a, b) => b.createdAt - a.createdAt);
    closeSheet();
    route();
    toast(`Imported ${added} recipe${added === 1 ? "" : "s"}`);
  } catch {
    toast("That file isn’t a recipes backup");
  }
}

// ---------- Timers ----------
// Stored with their end time, so they survive reloads and the app sleeping.

let timers = JSON.parse(localStorage.getItem("timers") || "[]");
let tickHandle = null;
let audioCtx = null;

const saveTimers = () => localStorage.setItem("timers", JSON.stringify(timers));
const remaining = (t) => (t.pausedLeft != null ? t.pausedLeft : Math.max(0, Math.round((t.end - Date.now()) / 1000)));
const fmt = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

function startTimer(recipe, stepIndex, seconds) {
  audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
  audioCtx.resume?.();
  if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  timers.push({ id: uid(), recipeId: recipe.id, step: stepIndex + 1, title: recipe.title, end: Date.now() + seconds * 1000, fired: false });
  saveTimers();
  tickTimers();
}

function beep() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, now + i * 0.35);
    g.gain.exponentialRampToValueAtTime(0.3, now + i * 0.35 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.35 + 0.25);
    o.connect(g).connect(audioCtx.destination);
    o.start(now + i * 0.35);
    o.stop(now + i * 0.35 + 0.3);
  }
}

function fire(t) {
  t.fired = true;
  saveTimers();
  beep();
  navigator.vibrate?.([300, 120, 300, 120, 500]);
  if ("Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker?.ready
      .then((reg) => reg.showNotification(`Step ${t.step} is done`, { body: t.title, tag: t.id }))
      .catch(() => new Notification(`Step ${t.step} is done`, { body: t.title }));
  }
}

function tickTimers() {
  for (const t of timers) if (!t.fired && t.pausedLeft == null && remaining(t) === 0) fire(t);
  const el = $("#timers");
  el.innerHTML = timers
    .map((t) => {
      const left = remaining(t);
      const done = t.fired;
      return `<div class="timer ${done ? "done" : ""} ${t.pausedLeft != null ? "paused" : ""}" data-timer="${t.id}">
        <span class="t-label" data-action="timer-open">${t.step ? `<b>Step ${t.step}</b> ${esc(t.title)}` : esc(t.label)}</span>
        <span class="t-time">${done ? "Done" : fmt(left)}</span>
        ${done ? "" : `<button data-action="timer-pause" aria-label="${t.pausedLeft != null ? "Resume" : "Pause"}">${icon(t.pausedLeft != null ? "play" : "pause")}</button>`}
        <button data-action="timer-close" aria-label="Dismiss">${icon("x")}</button>
      </div>`;
    })
    .join("");
  document.body.classList.toggle("has-timers", timers.length > 0);
  if (timers.length && !tickHandle) tickHandle = setInterval(tickTimers, 1000);
  if (!timers.length && tickHandle) {
    clearInterval(tickHandle);
    tickHandle = null;
  }
}

function timerAction(action, id) {
  const t = timers.find((x) => x.id === id);
  if (!t) return;
  if (action === "timer-close") timers = timers.filter((x) => x !== t);
  if (action === "timer-pause") {
    if (t.pausedLeft != null) {
      t.end = Date.now() + t.pausedLeft * 1000;
      delete t.pausedLeft;
    } else t.pausedLeft = remaining(t);
  }
  if (action === "timer-open") {
    if (byId(t.recipeId)) location.hash = `#/r/${t.recipeId}`;
    if (t.fired) timers = timers.filter((x) => x !== t);
  }
  saveTimers();
  tickTimers();
}

// ---------- Holding a card ----------

let holdTimer;
let held = false; // the finger that opened the menu is still down: ignore the click it ends with
function hold(card) {
  clearTimeout(holdTimer);
  const r = byId(card.dataset.id);
  if (!r || held) return;
  held = true;
  navigator.vibrate?.(8);
  openCardMenu(r);
}
document.addEventListener("pointerdown", (e) => {
  held = false;
  clearTimeout(holdTimer);
  const card = e.target.closest(".card");
  if (!card || !e.isPrimary || e.button) return;
  const { clientX, clientY } = e;
  holdTimer = setTimeout(() => hold(card), 500);
  const move = (ev) => Math.hypot(ev.clientX - clientX, ev.clientY - clientY) > 10 && stop();
  const stop = () => {
    clearTimeout(holdTimer);
    document.removeEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel"]) document.removeEventListener(type, stop);
  };
  document.addEventListener("pointermove", move);
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, stop);
});
document.addEventListener("contextmenu", (e) => {
  const card = e.target.closest(".card");
  if (!card) return;
  e.preventDefault();
  hold(card);
  if (e.button === 2) held = false; // a mouse: the next click is a real one
});
document.addEventListener(
  "click",
  (e) => {
    if (!held) return;
    held = false;
    e.preventDefault();
    e.stopPropagation();
  },
  true
);

// ---------- Events ----------

document.addEventListener("click", async (e) => {
  const current = byId(app.dataset.id);

  const chip = e.target.closest("[data-chip]");
  if (chip) {
    filter.chip = filter.chip === chip.dataset.chip ? "" : chip.dataset.chip;
    $("#chips").innerHTML = chipsHtml();
    $("#list").innerHTML = gridHtml();
    return;
  }

  const course = e.target.closest("[data-course]");
  if (course && current) {
    current.course = current.course === course.dataset.course ? "" : course.dataset.course;
    return refreshTags(current);
  }
  const level = e.target.closest("[data-difficulty]");
  if (level && current) {
    current.difficulty = current.difficulty === level.dataset.difficulty ? "" : level.dataset.difficulty;
    return refreshTags(current);
  }
  const tag = e.target.closest("[data-tag]");
  if (tag && current) {
    const t = tag.dataset.tag;
    current.tags = current.tags.includes(t) ? current.tags.filter((x) => x !== t) : [...current.tags, t];
    return refreshTags(current);
  }

  const tchip = e.target.closest(".tchip");
  if (tchip && current) {
    const step = +tchip.closest("[data-step]").dataset.step;
    startTimer(current, step, +tchip.dataset.sec);
    return;
  }

  const ing = e.target.closest("[data-ing]");
  if (ing && current) return toggle(current, "have", +ing.dataset.ing, ing);
  const step = e.target.closest("[data-step]");
  if (step && current) return toggle(current, "done", +step.dataset.step, step);

  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (action.startsWith("timer-")) return timerAction(action, el.closest("[data-timer]").dataset.timer);

  switch (action) {
    case "home":
      if (fromHome) history.back();
      else location.replace("#/");
      break;
    case "add":
      openAdd();
      break;
    case "settings":
      openSettings();
      break;
    case "close-sheet":
      closeSheet();
      break;
    case "paste":
      try {
        $("#add-url").value = (await navigator.clipboard.readText()).trim();
      } catch {
        toast("Clipboard not available, paste by hand");
      }
      break;
    case "show-text":
      $("#text-wrap").hidden = false;
      el.hidden = true;
      $("#add-text").focus();
      break;
    case "do-import":
      doImport();
      break;
    case "take-photo":
      if (settings.apiKey) $("#page-input").click();
      else setStatus("Add an Anthropic API key in Settings to read photos.", "error");
      break;
    case "pick-page":
      $("#page-input").click();
      break;
    case "crop-page":
      showPage(+el.dataset.i);
      break;
    case "crop-use":
      finishCrop(true);
      break;
    case "crop-none":
      finishCrop(false);
      break;
    case "crop-again":
      if (current) openCrop({ pages: current.pages, recipe: current });
      break;
    case "reset":
      closeSheet();
      if (current) resetChecks(current);
      break;
    case "more":
      if (current) openMore(current);
      break;
    case "edit":
      if (current) {
        closeSheet();
        startEdit(current);
      }
      break;
    case "done-edit":
      if (current) {
        finishEdit(current);
        renderDetail(current);
      }
      break;
    case "del-ing":
      if (current) {
        current.ingredients.splice(+el.dataset.i, 1);
        current.have = dropIndex(current.have, +el.dataset.i);
        saveSoon(current);
        renderDetail(current);
      }
      break;
    case "add-ing":
      if (current) addIngredient(current);
      break;
    case "del-step":
      if (current) {
        removeStep(current, +el.dataset.i);
        saveSoon(current);
        renderDetail(current);
      }
      break;
    case "add-step":
      if (current) addStep(current);
      break;
    case "add-note":
      if (current) addNote(current);
      break;
    case "del-note":
      if (current) {
        current.notes.splice(+el.dataset.i, 1);
        saveSoon(current);
        renderDetail(current);
      }
      break;
    case "tags":
      if (current) openTagSheet(current);
      break;
    case "add-tag":
      if (current) addTag(current);
      break;
    case "reparse":
      if (current) reparseWithAi(current);
      break;
    case "delete":
      if (byId(el.dataset.id)) deleteRecipe(byId(el.dataset.id));
      break;
    case "tag-older":
      tagOlder(el);
      break;
    case "save-settings":
      settings.workerUrl = $("#s-worker").value;
      settings.apiKey = $("#s-key").value;
      settings.credit = $("#s-credit").value;
      closeSheet();
      toast("Settings saved");
      break;
    case "export":
      exportBackup();
      break;
    case "import-file":
      $("#import-input").click();
      break;
  }
});

document.addEventListener("input", (e) => {
  const r = byId(app.dataset.id);
  if (r && editingId === r.id && e.target.dataset.field) onEditInput(r, e.target);
});

document.addEventListener("keydown", (e) => {
  const r = byId(app.dataset.id);
  if (e.key === "Enter" && e.target.id === "new-tag" && r) {
    e.preventDefault();
    return addTag(r);
  }
  // Enter in an ingredient jumps to the next one, or adds a new row after the last.
  if (e.key === "Enter" && r && /^ing-/.test(e.target.dataset.field || "")) {
    e.preventDefault();
    const next = $(`[data-field="ing-name"][data-i="${+e.target.dataset.i + 1}"]`);
    if (next) next.focus();
    else addIngredient(r);
    return;
  }
  if (e.key === "Escape") closeSheet();
  if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-step]")) {
    e.preventDefault();
    e.target.click();
  }
});

// ---------- Start ----------

async function start() {
  recipes = (await db.all()).sort((a, b) => b.createdAt - a.createdAt);
  for (const r of recipes) if (migrate(r)) db.put(r);
  route();
  tickTimers();

  // Opened from the Android share sheet (or a ?url= link).
  const params = new URLSearchParams(location.search);
  const shared = [params.get("url"), params.get("text"), params.get("title")].join(" ");
  const link = shared.match(/https?:\/\/(?:www\.)?instagram\.com\/\S+/)?.[0];
  if (link) {
    history.replaceState(null, "", location.pathname + location.hash);
    openAdd(link, true);
  }

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
}
start();
