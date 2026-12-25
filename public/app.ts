// Relative URLs only: ai-space serves the app under an origin of its own.
import { counts, finalText, type Decision, type Diff } from "./final.ts";
import { escapeHtml, renderMarkdown } from "./md.ts";

// Every visible string, in Chinese and English (docs/app-spec.md#app-pages in ai-space). Add a key
// to both dictionaries; mark fixed text in index.html with data-i18n="key".
const MESSAGES = {
  en: {
    title: "Humanize",
    language: "Language",
    theme_system: "Theme: system",
    theme_light: "Theme: light",
    theme_dark: "Theme: dark",
    themeNext: "click to change",
    tab_list: "List",
    tab_result: "Edit",
    tab_convo: "Conversation",
    tabs: "Show",
    new: "New edit",
    list_empty: "No edits yet",
    loading: "Loading…",
    copy: "Copy final text",
    copy_short: "Copy",
    copied: "Copied",
    copy_failed: "Could not copy",
    download: "Download",
    download_md: "Markdown (.md)",
    download_txt: "Plain text (.txt)",
    delete: "Delete",
    delete_ask: "Delete this edit?",
    delete_yes: "Delete",
    cancel: "Cancel",
    working: "The editor is working on your text",
    revising: "The editor is revising; the changes below update when it is done",
    no_result: "There is no edit yet. See the conversation.",
    try_again: "Try again",
    found: "Found: {list}",
    found_none: "No machine-written patterns found",
    view_changes: "Changes",
    view_final: "Final",
    count: "{n} changes · {a} accepted · {r} rejected",
    count_one: "1 change · {a} accepted · {r} rejected",
    count_none: "No changes: the editor left the text as it was.",
    accept_all: "Accept all",
    reject_all: "Reject all",
    accept: "Accept",
    reject: "Reject",
    chg_was: "Original: {text}",
    chg_now: "Edit: {text}",
    chg_empty: "(nothing)",
    final_note: "The text under your decisions. Changes you have not decided count as accepted.",
    form_title: "Edit a piece of writing",
    form_lead: "The editor marks patterns typical of machine-written text and edits them out, keeping your facts and meaning. You review every change.",
    f_text: "Your text",
    f_text_ph: "Paste the text to edit: an article, an email, a post, a document.",
    f_count: "{n} / {max}",
    f_kind: "What it is",
    kind_article: "Article",
    kind_email: "Email",
    kind_social: "Social post",
    kind_document: "Document",
    kind_other: "Other",
    f_strength: "How strongly to edit",
    strength_light: "Light",
    strength_standard: "Standard",
    strength_thorough: "Thorough",
    strength_light_note: "Only the clearest patterns; sentences that already read well stay as they are.",
    strength_standard_note: "The skill's full pass, keeping your paragraphs in place.",
    strength_thorough_note: "Freer rewriting: sentences and paragraphs may be merged or reordered.",
    f_sample: "A sample of your own writing (optional)",
    f_sample_ph: "A few paragraphs you wrote yourself, so the edit can match your voice.",
    f_sample_note: "Used only for its style: sentence length, word choice, punctuation. Nothing from it goes into the edit.",
    f_submit: "Edit the text",
    f_sending: "Starting…",
    you: "You",
    agent: "Editor",
    steps: "{n} steps",
    meta: "{kind} · {strength} · {chars} characters",
    meta_sample: "with a voice sample",
    skill_zh: "Chinese skill",
    skill_en: "English skill",
    show_text: "Show the text",
    thinking: "Working…",
    stopped: "Stopped. The last edit, if any, stays as it was.",
    composer_ph: "Ask for more, for example: keep the second paragraph as it was",
    composer_wait: "Wait for the editor to finish, or stop it.",
    composer_hint: "Enter to send · Shift+Enter for a new line",
    mark_running: "Being edited",
    mark_failed: "Not finished",
    send: "Send",
    stop: "Stop",
    just_now: "just now",
    model: "Model",
    model_default: "Default (the Space's choice)",
    model_unavail: "not available: {reason}",
    model_other_runtime: "this conversation runs on {runtime}",
    model_signed_out: "not signed in",
    model_offline: "offline",
    tier_basic: "Basic",
    tier_junior: "Junior",
    tier_intermediate: "Intermediate",
    tier_advanced: "Advanced",
    err_model_invalid: "This model cannot be used here. Choose another one, or Default.",
    err_runtime_switch: "This conversation runs on {detail}; a follow-up stays on it. Pick a {detail} model, or start a new edit.",
    err_bad_request: "The request was malformed.",
    err_text_missing: "Paste the text to edit.",
    err_text_too_long: "The text is too long (at most {detail} characters).",
    err_kind_invalid: "Choose what the text is.",
    err_strength_invalid: "Choose how strongly to edit.",
    err_sample_too_long: "The sample is too long (at most {detail} characters).",
    err_message_empty: "Write a message first.",
    err_message_too_long: "The message is too long (at most {detail} characters).",
    err_decision_invalid: "That change is no longer in the edit. Reload the page.",
    err_not_found: "This edit no longer exists.",
    err_busy: "The editor is still working on this text. Wait for it to finish, or stop it.",
    err_space_unavailable: "This app needs ai-space to edit text: open it from your Space.",
    err_chat_failed: "The editor could not finish this turn. {detail}",
    err_interrupted: "The run was interrupted before it finished.",
    err_no_result: "The editor finished without writing its edit.",
    err_result_invalid: "The editor's edit could not be read ({detail}). The last good edit, if any, is kept.",
    err_nothing_to_retry: "There is nothing to try again.",
    err_cross_origin: "That request was refused.",
    err_internal: "Something went wrong in the app.",
    err_network: "The app is not answering. Check the connection and try again.",
  },
  zh: {
    title: "去 AI 味",
    language: "语言",
    theme_system: "主题：跟随系统",
    theme_light: "主题：浅色",
    theme_dark: "主题：深色",
    themeNext: "点击切换",
    tab_list: "列表",
    tab_result: "改稿",
    tab_convo: "对话",
    tabs: "显示",
    new: "新建",
    list_empty: "还没有改稿",
    loading: "加载中…",
    copy: "复制定稿",
    copy_short: "复制",
    copied: "已复制",
    copy_failed: "复制失败",
    download: "下载",
    download_md: "Markdown（.md）",
    download_txt: "纯文本（.txt）",
    delete: "删除",
    delete_ask: "删除这份改稿？",
    delete_yes: "删除",
    cancel: "取消",
    working: "编辑正在修改你的文字",
    revising: "编辑正在重改，完成后下方的改动会更新",
    no_result: "还没有改稿，请看对话。",
    try_again: "重试",
    found: "发现：{list}",
    found_none: "没有发现机器写作的痕迹",
    view_changes: "改动",
    view_final: "定稿",
    count: "{n} 处改动 · 接受 {a} · 拒绝 {r}",
    count_one: "1 处改动 · 接受 {a} · 拒绝 {r}",
    count_none: "没有改动：编辑保留了原文。",
    accept_all: "全部接受",
    reject_all: "全部拒绝",
    accept: "接受",
    reject: "拒绝",
    chg_was: "原文：{text}",
    chg_now: "改为：{text}",
    chg_empty: "（无）",
    final_note: "按你的选择得到的文字。还没决定的改动按接受计算。",
    form_title: "修改一段文字",
    form_lead: "编辑会找出机器写作常见的模式并改掉，保留你的事实和原意。每一处改动都由你确认。",
    f_text: "你的文字",
    f_text_ph: "粘贴要修改的文字：文章、邮件、帖子或文档。",
    f_count: "{n} / {max}",
    f_kind: "文字类型",
    kind_article: "文章",
    kind_email: "邮件",
    kind_social: "社交帖子",
    kind_document: "文档",
    kind_other: "其他",
    f_strength: "修改力度",
    strength_light: "轻",
    strength_standard: "标准",
    strength_thorough: "彻底",
    strength_light_note: "只改最明显的问题，本来通顺的句子原样保留。",
    strength_standard_note: "按技能完整走一遍，段落位置不变。",
    strength_thorough_note: "改得更自由：句子和段落可以合并或调整顺序。",
    f_sample: "你自己写的一段文字（可不填）",
    f_sample_ph: "几段你亲手写的文字，让改稿贴近你的语气。",
    f_sample_note: "只参考它的风格：句子长短、用词、标点。其中的内容不会进入改稿。",
    f_submit: "开始修改",
    f_sending: "正在开始…",
    you: "你",
    agent: "改稿编辑",
    steps: "{n} 个步骤",
    meta: "{kind} · {strength} · {chars} 字",
    meta_sample: "附语气样本",
    skill_zh: "中文技能",
    skill_en: "英文技能",
    show_text: "查看原文",
    thinking: "正在处理…",
    stopped: "已停止。之前的改稿（如果有）保持不变。",
    composer_ph: "继续提要求，例如：第二段保持原样",
    composer_wait: "等编辑做完，或者先停下它。",
    composer_hint: "Enter 发送 · Shift+Enter 换行",
    mark_running: "正在修改",
    mark_failed: "没改完",
    send: "发送",
    stop: "停止",
    just_now: "刚刚",
    model: "模型",
    model_default: "默认（跟随 Space 设置）",
    model_unavail: "不可用：{reason}",
    model_other_runtime: "这段对话运行在 {runtime} 上",
    model_signed_out: "未登录",
    model_offline: "离线",
    tier_basic: "基础",
    tier_junior: "初级",
    tier_intermediate: "中级",
    tier_advanced: "高级",
    err_model_invalid: "这个模型在这里用不了，请换一个，或选默认。",
    err_runtime_switch: "这段对话运行在 {detail} 上，后续消息只能留在它上面。请选 {detail} 的模型，或新建一份改稿。",
    err_bad_request: "请求格式不对。",
    err_text_missing: "请粘贴要修改的文字。",
    err_text_too_long: "文字太长了（最多 {detail} 个字符）。",
    err_kind_invalid: "请选择文字类型。",
    err_strength_invalid: "请选择修改力度。",
    err_sample_too_long: "样本太长了（最多 {detail} 个字符）。",
    err_message_empty: "先写点什么。",
    err_message_too_long: "消息太长了（最多 {detail} 个字符）。",
    err_decision_invalid: "这处改动已经不在改稿里了，请刷新页面。",
    err_not_found: "这份改稿已经不存在。",
    err_busy: "编辑还在处理这段文字。等它做完，或者先停下它。",
    err_space_unavailable: "这个应用要在 ai-space 里才能改稿：请从你的 Space 打开它。",
    err_chat_failed: "编辑这一轮没能完成。{detail}",
    err_interrupted: "这次运行在完成前被中断了。",
    err_no_result: "编辑结束了，但没有写出改稿。",
    err_result_invalid: "编辑写出的改稿无法读取（{detail}）。之前可用的改稿（如果有）会保留。",
    err_nothing_to_retry: "没有可以重试的内容。",
    err_cross_origin: "这个请求被拒绝了。",
    err_internal: "应用内部出了点问题。",
    err_network: "应用没有响应，请检查连接后再试。",
  },
} as const;
type Lang = keyof typeof MESSAGES;
type Key = keyof (typeof MESSAGES)["en"];
type Theme = "system" | "light" | "dark";

type Item = {
  id: string; title: string; kind: string; strength: string; lang: "zh" | "en"; hasSample: boolean; chars: number;
  status: "running" | "done" | "failed"; sessionId: string | null; model: string | null; sessionRuntime: string | null; version: number; createdAt: number; updatedAt: number;
};
type Part = { k: "text" | "step"; v: string };
type Message = {
  id: number; item: string; role: "user" | "agent"; text: string; parts: Part[]; status: "done" | "running" | "failed" | "stopped";
  error: string | null; detail: string | null; runId: string | null; createdAt: number; finishedAt: number | null;
};
type Pattern = { name: string; count: number; example: string };
type View = { result: { language: "zh" | "en"; edited: string; patterns: Pattern[]; notes: string }; diff: Diff; decisions: Record<string, Decision> };
type Pane = "list" | "result" | "convo";
type ModelOption = { value: string; runtime: string; tier: string; model: string; unavailable?: string; machine?: string };

const root = document.documentElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const save = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* private mode: the choice lasts this visit */ }
};
const load = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
// The inline script in index.html already chose both before the first paint.
let lang: Lang = root.lang.startsWith("zh") ? "zh" : "en";
let theme: Theme = (root.dataset.theme as Theme | undefined) ?? "system";
if (new URLSearchParams(location.search).get("lang")) save("humanize.lang", lang);

const t = (key: Key, vars: Record<string, string | number> = {}) =>
  (MESSAGES[lang][key] as string).replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] !== undefined ? String(vars[k]) : m));
const errText = (code: string | null | undefined, detail?: string | null) => {
  const key = `err_${code ?? "internal"}` as Key;
  return t(key in MESSAGES.en ? key : "err_internal", { detail: detail ?? "" }).trim();
};
const num = (n: number) => n.toLocaleString(lang === "zh" ? "zh-CN" : "en");

const ICONS: Record<Theme, string> = {
  system: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
};
const MAX_TEXT = 20_000;

// ---- state ----
const S = {
  items: [] as Item[],
  loaded: false,
  current: null as string | null,
  messages: [] as Message[],
  original: "",
  view: null as View | null,
  viewVersion: -1,
  pane: "result" as Pane,
  tab: "changes" as "changes" | "final",
  confirming: false,
  formError: "",
  formErrorDetail: "",
  composerError: "",
  composerErrorDetail: "",
  decisionError: "",
  notice: "",
  sending: false,
  copied: "" as "" | "copied" | "copy_failed",
};
let pendingNotice = "";
/** The Space's model choices for the editor (GET api/models); `at` 0: not loaded yet. */
const M = { options: [] as ModelOption[], defaultRuntime: null as string | null, at: 0 };
/** The composer's pick per item until it goes out with a message. */
const picks = new Map<string, string>();
let deleting: string | null = null;

const coarse = () => matchMedia("(pointer: coarse)").matches;
const runningMessage = () => [...S.messages].reverse().find((m) => m.role === "agent" && m.status === "running") ?? null;
const clock = (since: number) => {
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
let ticker: ReturnType<typeof setInterval> | null = null;
function setTicker(on: boolean) {
  if (on && !ticker) ticker = setInterval(() => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-since]")) el.textContent = clock(Number(el.dataset.since));
  }, 1000);
  else if (!on && ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}

class ApiError extends Error {
  constructor(readonly code: string, readonly detail?: string) {
    super(code);
  }
}
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError("network");
  }
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: string; detail?: string } & T) | null;
  if (!res.ok || !body || body.ok === false) throw new ApiError(body?.error ?? "internal", body?.detail);
  return body;
}
const postJson = <T>(path: string, data: unknown) => api<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });

const itemOf = (id: string | null) => S.items.find((d) => d.id === id) ?? null;

function relTime(ms: number): string {
  const diff = (ms - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return t("just_now");
  const rtf = new Intl.RelativeTimeFormat(lang === "zh" ? "zh-CN" : "en", { numeric: "auto" });
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(ms).toLocaleDateString(lang === "zh" ? "zh-CN" : "en");
}

const openSteps = new Set<number>();

// ---- painting ----
function paintChrome() {
  root.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = t("title");
  for (const el of document.querySelectorAll<HTMLElement>("[data-i18n]")) el.textContent = t(el.dataset.i18n as Key);
  const langs = $("#langs");
  langs.setAttribute("aria-label", t("language"));
  for (const b of langs.querySelectorAll<HTMLElement>("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  const button = $<HTMLButtonElement>("#theme");
  button.title = `${t(`theme_${theme}`)} (${t("themeNext")})`;
  button.setAttribute("aria-label", button.title);
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[theme]}</svg>`;
  $("#tabs").setAttribute("aria-label", t("tabs"));
  $<HTMLTextAreaElement>("#f-text").placeholder = t("f_text_ph");
  $<HTMLTextAreaElement>("#f-sample").placeholder = t("f_sample_ph");
  $<HTMLTextAreaElement>("#c-text").placeholder = t("composer_ph");
  $<HTMLTextAreaElement>("#c-text").setAttribute("aria-label", t("composer_ph"));
  $("#view-tabs").setAttribute("aria-label", t("tab_result"));
  // The form's lead line sits under its title.
  let lead = document.querySelector<HTMLElement>("#form .lead");
  if (!lead) {
    lead = document.createElement("p");
    lead.className = "lead muted";
    $("#form h2").after(lead);
  }
  lead.textContent = t("form_lead");
  paintFormMeta();
}

function paintFormMeta() {
  const n = Array.from($<HTMLTextAreaElement>("#f-text").value).length;
  const c = $("#f-count");
  c.textContent = t("f_count", { n: num(n), max: num(MAX_TEXT) });
  c.classList.toggle("over", n > MAX_TEXT);
  const s = document.querySelector<HTMLInputElement>('#form input[name="strength"]:checked')?.value ?? "standard";
  $("#strength-note").textContent = t(`strength_${s}_note` as Key);
}

type Field = "text" | "sample" | "model";
const FIELD_OF: Record<string, Field> = { text_missing: "text", text_too_long: "text", sample_too_long: "sample", model_invalid: "model" };

function paintFormErrors() {
  const field = FIELD_OF[S.formError];
  const text = S.formError ? errText(S.formError, S.formErrorDetail) : "";
  for (const f of ["text", "sample", "model"] as Field[]) {
    const el = $(`#e-${f}`);
    const on = field === f;
    el.hidden = !on;
    el.textContent = on ? text : "";
    const ctl = $(`#f-${f}`);
    if (on) ctl.setAttribute("aria-invalid", "true");
    else ctl.removeAttribute("aria-invalid");
  }
  const general = $("#form-error");
  general.hidden = !text || !!field;
  general.textContent = text && !field ? text : "";
  const notice = $("#form-notice");
  notice.hidden = !S.notice;
  notice.textContent = S.notice ? errText(S.notice) : "";
}

function showFormError(code: string, detail = "") {
  S.formError = code;
  S.formErrorDetail = detail;
  paintResult();
  const field = FIELD_OF[code];
  const target = field ? $(`#f-${field}`) : $("#form-error");
  if (field) target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
}

function clearFormError() {
  if (!S.formError && !S.notice) return;
  S.formError = "";
  S.formErrorDetail = "";
  S.notice = "";
  paintFormErrors();
}

// ---- model pick ----
const TIERS = ["basic", "junior", "intermediate", "advanced"];
const tierName = (tier: string) => (TIERS.includes(tier) ? t(`tier_${tier}` as Key) : tier);
const runtimeName = (r: string) => r.charAt(0).toUpperCase() + r.slice(1);
const reasonText = (r: string) => (r === "signed-out" ? t("model_signed_out") : r === "offline" ? t("model_offline") : r);
/**
 * Default first, then one group per runtime. `lockRuntime`: a session's runtime; options of other
 * runtimes are disabled with that reason (a follow-up stays on its session's runtime).
 */
function modelOptionsHtml(selected: string, lockRuntime: string | null): string {
  const opt = (value: string, text: string, why = "") => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}${why ? " disabled" : ""}>${escapeHtml(why ? `${text} (${why})` : text)}</option>`;
  const defaultLocked = lockRuntime && M.defaultRuntime && M.defaultRuntime !== lockRuntime ? t("model_other_runtime", { runtime: runtimeName(lockRuntime) }) : "";
  let html = opt("", t("model_default"), defaultLocked);
  const groups = new Map<string, ModelOption[]>();
  for (const o of M.options) groups.set(o.runtime, [...(groups.get(o.runtime) ?? []), o]);
  for (const [rt, list] of groups) {
    html += `<optgroup label="${escapeHtml(runtimeName(rt))}">${list
      .map((o) => opt(o.value, `${tierName(o.tier)}${o.model ? ` · ${o.model}` : ""}`, o.unavailable ? t("model_unavail", { reason: reasonText(o.unavailable) }) : lockRuntime && o.runtime !== lockRuntime ? t("model_other_runtime", { runtime: runtimeName(lockRuntime) }) : ""))
      .join("")}</optgroup>`;
  }
  if (selected && !M.options.some((o) => o.value === selected)) html += opt(selected, selected);
  return html;
}
function paintPick(sel: HTMLSelectElement, value: string, lockRuntime: string | null, disabled: boolean) {
  const html = modelOptionsHtml(value, lockRuntime);
  if (sel.dataset.sig !== html) {
    sel.innerHTML = html;
    sel.dataset.sig = html;
  }
  if (sel.value !== value) sel.value = value;
  sel.disabled = disabled;
  sel.setAttribute("aria-label", t("model"));
  sel.title = t("model");
}
const offered = (v: string) => M.options.some((o) => o.value === v && !o.unavailable);
const formPick = () => {
  const v = load("humanize.model") ?? "";
  return v && offered(v) ? v : "";
};
const chipPick = (d: Item) => picks.get(d.id) ?? d.model ?? "";
let modelsLoading: Promise<void> | null = null;
function loadModels(): Promise<void> {
  if (modelsLoading) return modelsLoading;
  modelsLoading = (async () => {
    try {
      const r = await api<{ options?: ModelOption[]; defaultRuntime?: string | null }>("api/models");
      M.options = (r.options ?? []).filter((o) => !o.machine && !o.value.includes(":"));
      M.defaultRuntime = r.defaultRuntime ?? null;
    } catch {
      // the choices stay as they were; Default always works
    }
    M.at = Date.now();
    paintResult();
    paintConvo();
  })().finally(() => (modelsLoading = null));
  return modelsLoading;
}

function paintList() {
  $("#items").innerHTML = S.items
    .map((d) => {
      const label = d.status === "running" ? t("mark_running") : d.status === "failed" ? t("mark_failed") : "";
      const mark = label ? `<span class="mark ${d.status}" title="${escapeHtml(label)}"><span class="vh">${escapeHtml(label)}</span></span>` : "";
      return `<li><a href="#/d/${d.id}" data-id="${d.id}" aria-current="${d.id === S.current}"><span class="t">${escapeHtml(d.title || "…")}</span><span class="when">${escapeHtml(relTime(d.createdAt))}</span>${mark}</a></li>`;
    })
    .join("");
  const empty = $("#list-empty");
  empty.hidden = S.items.length > 0;
  empty.textContent = S.loaded ? t("list_empty") : t("loading");
}

function paintPanes() {
  const main = $("#main");
  const item = itemOf(S.current);
  main.classList.toggle("no-item", !item);
  if (!item && S.pane === "convo") S.pane = "result";
  main.dataset.pane = S.pane;
  for (const b of document.querySelectorAll<HTMLButtonElement>("#tabs [data-pane]")) {
    b.setAttribute("aria-selected", String(b.dataset.pane === S.pane));
    b.disabled = b.dataset.pane === "convo" && !item;
  }
}

/** Patterns as one line: "3 × rule of three, 2 × inflated significance". */
function patternsLine(v: View): string {
  const ps = v.result.patterns;
  if (!ps.length) return t("found_none");
  return t("found", { list: ps.map((p) => `${p.count} × ${p.name}`).join(lang === "zh" ? "，" : ", ") });
}

const stateOf = (id: string): Decision | "pending" => S.view?.decisions[id] ?? "pending";

function changeHtml(c: { id: string; before: string; after: string }): string {
  const st = stateOf(c.id);
  const tip = `${t("chg_was", { text: c.before.trim() || t("chg_empty") })}\n${t("chg_now", { text: c.after.trim() || t("chg_empty") })}`;
  const del = c.before ? `<del>${escapeHtml(c.before)}</del>` : "";
  const ins = c.after ? `<ins>${escapeHtml(c.after)}</ins>` : "";
  const ctl = `<span class="ctl"><button type="button" data-act="accepted" data-id="${c.id}" aria-pressed="${st === "accepted"}" aria-label="${escapeHtml(t("accept"))}" title="${escapeHtml(t("accept"))}">✓</button><button type="button" data-act="rejected" data-id="${c.id}" aria-pressed="${st === "rejected"}" aria-label="${escapeHtml(t("reject"))}" title="${escapeHtml(t("reject"))}">✕</button></span>`;
  return `<span class="chg ${st}" data-id="${c.id}" title="${escapeHtml(tip)}">${del}${ins}</span>${ctl}`;
}

function paintChanges() {
  const v = S.view;
  if (!v) return;
  const byId = new Map(v.diff.changes.map((c) => [c.id, c]));
  $("#changes-text").innerHTML = v.diff.blocks
    .map((b) => `<p>${b.map((s) => (s.kind === "same" ? escapeHtml(s.text) : byId.has(s.id) ? changeHtml(byId.get(s.id)!) : "")).join("")}</p>`)
    .join("");
  paintCounts();
}

function paintCounts() {
  const v = S.view;
  if (!v) return;
  const c = counts(v.diff, v.decisions);
  const line = $("#count");
  if (S.decisionError) {
    line.textContent = errText(S.decisionError);
    line.classList.add("c-error");
  } else {
    line.classList.remove("c-error");
    line.textContent = c.changes === 0 ? t("count_none") : t(c.changes === 1 ? "count_one" : "count", { n: c.changes, a: c.accepted, r: c.rejected });
  }
  $("#accept-all").hidden = c.changes === 0;
  $("#reject-all").hidden = c.changes === 0;
  $("#final-text").innerHTML = finalText(v.diff, v.decisions)
    .split("\n\n")
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join("");
}

function paintResult() {
  const item = itemOf(S.current);
  const form = $("#form");
  const toolbar = $("#toolbar");
  const stage = $("#stage");
  if (!item) {
    form.hidden = false;
    toolbar.hidden = true;
    stage.hidden = true;
    setTicker(false);
    paintFormErrors();
    paintFormMeta();
    paintPick($<HTMLSelectElement>("#f-model"), formPick(), null, S.sending);
    const submit = $<HTMLButtonElement>("#f-submit");
    submit.disabled = S.sending;
    submit.textContent = S.sending ? t("f_sending") : t("f_submit");
    return;
  }
  form.hidden = true;
  toolbar.hidden = false;
  stage.hidden = false;
  $("#item-title").textContent = item.title;
  $("#item-title").title = item.title;
  const v = S.view;
  const has = !!v;
  const copy = $<HTMLButtonElement>("#copy");
  copy.disabled = !has;
  const narrow = matchMedia("(max-width: 799px)").matches;
  copy.textContent = S.copied ? t(S.copied) : narrow ? t("copy_short") : t("copy");
  const dl = $<HTMLDetailsElement>("#download");
  dl.classList.toggle("disabled", !has);
  const sum = dl.querySelector("summary")!;
  sum.setAttribute("aria-disabled", String(!has));
  $<HTMLAnchorElement>("#dl-md").href = `api/items/${item.id}/download?format=md`;
  $<HTMLAnchorElement>("#dl-txt").href = `api/items/${item.id}/download?format=txt`;
  if (!has) dl.open = false;
  $("#actions").hidden = S.confirming;
  $("#confirm").hidden = !S.confirming;

  const run = runningMessage();
  const running = item.status === "running" || !!run;
  const since = run?.createdAt ?? item.createdAt;
  const note = $("#note");
  const strip = $("#strip");
  const doc = $("#doc");
  if (v) {
    note.hidden = true;
    doc.hidden = false;
    strip.hidden = !running;
    strip.innerHTML = running ? `${escapeHtml(t("revising"))} · <span class="clock" data-since="${since}">${clock(since)}</span>` : "";
    $("#found-line").textContent = patternsLine(v);
    $("#patterns").innerHTML = v.result.patterns
      .map((p) => `<li>${escapeHtml(`${p.count} × ${p.name}`)}${p.example ? ` <q>${escapeHtml(p.example)}</q>` : ""}</li>`)
      .join("");
    $("#patterns").hidden = !v.result.patterns.length;
    $("#notes").innerHTML = v.result.notes ? renderMarkdown(v.result.notes) : "";
    for (const b of document.querySelectorAll<HTMLElement>("#view-tabs [data-view]")) b.setAttribute("aria-selected", String(b.dataset.view === S.tab));
    $("#view-changes").hidden = S.tab !== "changes";
    $("#view-final").hidden = S.tab !== "final";
    paintChanges();
  } else {
    doc.hidden = true;
    strip.hidden = true;
    note.hidden = false;
    if (running) {
      const parts = run?.parts ?? [];
      const last = parts.length ? parts[parts.length - 1]!.v.replace(/\s+/g, " ").trim() : "";
      note.innerHTML = `<p class="muted">${escapeHtml(t("working"))} · <span class="clock" data-since="${since}">${clock(since)}</span>${last && parts[parts.length - 1]!.k === "step" ? ` · ${escapeHtml(last)}` : ""}</p>`;
    } else {
      const lastMsg = S.messages[S.messages.length - 1];
      const failed = lastMsg && lastMsg.role === "agent" && lastMsg.status !== "done";
      const line = failed && lastMsg.status === "failed" ? errText(lastMsg.error, lastMsg.detail) : t("no_result");
      note.innerHTML = `<p class="muted">${escapeHtml(line)}</p>${failed ? `<button type="button" class="btn" data-retry>${escapeHtml(t("try_again"))}</button>` : ""}`;
    }
  }
  setTicker(running);
}

function metaLine(item: Item): string {
  const bits = t("meta", { kind: t(`kind_${item.kind}` as Key), strength: t(`strength_${item.strength}` as Key), chars: num(item.chars) });
  const at = item.model ? item.model.indexOf("/") : -1;
  const model = item.model && at > 0 ? [`${runtimeName(item.model.slice(0, at))} · ${tierName(item.model.slice(at + 1))}`] : [];
  return [bits, t(item.lang === "zh" ? "skill_zh" : "skill_en"), ...(item.hasSample ? [t("meta_sample")] : []), ...model].join(" · ");
}

function messageHtml(m: Message, item: Item, first: boolean, last: boolean): string {
  if (m.role === "user") {
    if (first) {
      // The pasted text is long: the form's answers, the text folded away.
      return `<div class="msg user"><div class="who">${escapeHtml(t("you"))}</div><div class="meta">${escapeHtml(metaLine(item))}</div><details><summary>${escapeHtml(t("show_text"))}</summary><div class="body">${escapeHtml(m.text)}</div></details></div>`;
    }
    return `<div class="msg user"><div class="who">${escapeHtml(t("you"))}</div><div class="body">${escapeHtml(m.text)}</div></div>`;
  }
  let body = "";
  if (m.status === "running") {
    body = m.parts.map((p) => (p.k === "text" ? `<div class="md">${renderMarkdown(p.v)}</div>` : `<div class="step">${escapeHtml(p.v)}</div>`)).join("");
    if (!m.parts.length || m.parts[m.parts.length - 1]!.k === "text") body += `<div class="step">${escapeHtml(t("thinking"))}</div>`;
  } else {
    const steps = m.parts.filter((p) => p.k === "step");
    const texts = m.parts.filter((p) => p.k === "text");
    const lastText = texts[texts.length - 1];
    if (steps.length || texts.length > 1) {
      const inner = m.parts.filter((p) => p !== lastText).map((p) => (p.k === "text" ? `<div class="md">${renderMarkdown(p.v)}</div>` : `<div class="step">${escapeHtml(p.v)}</div>`)).join("");
      body += `<details data-id="${m.id}"${openSteps.has(m.id) ? " open" : ""}><summary>${escapeHtml(t("steps", { n: steps.length }))}</summary>${inner}</details>`;
    }
    if (lastText) body += `<div class="md">${renderMarkdown(lastText.v)}</div>`;
    if (m.status === "stopped") body += `<div class="note">${escapeHtml(t("stopped"))}</div>`;
    if (m.status === "failed") body += `<div class="note">${escapeHtml(errText(m.error, m.detail))}</div>`;
    if (last && m.status !== "done") body += `<button type="button" class="btn retry" data-retry>${escapeHtml(t("try_again"))}</button>`;
  }
  return `<div class="msg agent"><div class="who">${escapeHtml(t("agent"))}</div>${body}</div>`;
}

function paintConvo() {
  const item = itemOf(S.current);
  if (!item) return;
  const box = $("#messages");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.innerHTML = S.messages.map((m, i) => messageHtml(m, item, i === 0, i === S.messages.length - 1)).join("");
  if (atBottom) box.scrollTop = box.scrollHeight;
  const running = S.messages.some((m) => m.status === "running");
  $("#c-stop").hidden = !running;
  $<HTMLButtonElement>("#c-send").disabled = running || S.sending;
  paintPick($<HTMLSelectElement>("#c-model"), chipPick(item), item.sessionId ? item.sessionRuntime : null, running || S.sending);
  const err = $("#c-error");
  const errLine = S.composerError ? errText(S.composerError, S.composerErrorDetail) : "";
  err.hidden = !errLine;
  err.textContent = errLine;
  const hint = $("#c-hint");
  const hintLine = errLine ? "" : running ? t("composer_wait") : coarse() ? "" : t("composer_hint");
  hint.hidden = !hintLine;
  hint.textContent = hintLine;
}

function paint() {
  paintChrome();
  paintList();
  paintPanes();
  paintResult();
  paintConvo();
}

// ---- data ----
async function loadItems() {
  try {
    S.items = (await api<{ items: Item[] }>("api/items")).items;
  } catch {
    // the list stays as it was; the next live event or reload fills it
  }
  S.loaded = true;
}

function leaveGoneItem() {
  pendingNotice = "not_found";
  location.hash = "#/";
}

type ItemAnswer = { item: Item; original: string; messages: Message[]; view: View | null };
function take(r: ItemAnswer) {
  upsertItem(r.item);
  S.messages = r.messages;
  S.original = r.original;
  S.view = r.view;
  S.viewVersion = r.item.version;
}

async function openItem(id: string | null) {
  if (id !== S.current) S.tab = "changes";
  S.current = id;
  S.confirming = false;
  S.composerError = "";
  S.decisionError = "";
  S.copied = "";
  S.messages = [];
  S.view = null;
  S.viewVersion = -1;
  S.notice = pendingNotice;
  pendingNotice = "";
  if (id && itemOf(id)) paint();
  if (id) {
    try {
      const r = await api<ItemAnswer>(`api/items/${id}`);
      if (S.current !== id) return;
      take(r);
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_found" && S.current === id) {
        S.items = S.items.filter((d) => d.id !== id);
        leaveGoneItem();
        return;
      }
    }
  }
  paint();
  const box = $("#messages");
  box.scrollTop = box.scrollHeight;
}

let refreshing: Promise<void> | null = null;
function refresh(): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    await loadItems();
    const id = S.current;
    if (id) {
      try {
        const r = await api<ItemAnswer>(`api/items/${id}`);
        if (S.current === id) take(r);
      } catch (e) {
        if (e instanceof ApiError && e.code === "not_found" && S.current === id) leaveGoneItem();
      }
    }
    paintList();
    paintPanes();
    paintResult();
    paintConvo();
  })().finally(() => (refreshing = null));
  return refreshing;
}

function upsertItem(d: Item) {
  const i = S.items.findIndex((x) => x.id === d.id);
  if (i >= 0) S.items[i] = d;
  else S.items.unshift(d);
  S.items.sort((a, b) => b.createdAt - a.createdAt);
}

function upsertMessage(m: Message) {
  if (m.item !== S.current) return;
  const i = S.messages.findIndex((x) => x.id === m.id);
  if (i >= 0) S.messages[i] = m;
  else S.messages.push(m);
}

function route() {
  const m = /^#\/d\/([a-z0-9]{12})$/.exec(location.hash);
  const id = m ? m[1]! : null;
  if (id !== S.current || !id) void openItem(id);
}

let live: EventSource | null = null;
let liveRetry: ReturnType<typeof setTimeout> | null = null;
function openLive() {
  live = new EventSource("api/live");
  live.onerror = () => {
    if (!live || live.readyState !== EventSource.CLOSED || liveRetry) return;
    live.close();
    liveRetry = setTimeout(() => {
      liveRetry = null;
      openLive();
    }, 3000);
  };
  live.onmessage = (e) => {
    let ev: { type: string; item?: Item; message?: Message; id?: string; decisions?: Record<string, Decision> };
    try {
      ev = JSON.parse(e.data);
    } catch {
      return;
    }
    if (ev.type === "item" && ev.item) {
      upsertItem(ev.item);
      // A new result for the item on screen: fetch it (the event carries only the item).
      if (ev.item.id === S.current && ev.item.version !== S.viewVersion) void refresh();
    } else if (ev.type === "message" && ev.message) upsertMessage(ev.message);
    else if (ev.type === "decisions" && ev.id === S.current && S.view && ev.decisions) {
      S.view.decisions = ev.decisions;
    } else if (ev.type === "gone" && ev.id) {
      S.items = S.items.filter((d) => d.id !== ev.id);
      if (S.current === ev.id) {
        if (deleting === ev.id) location.hash = "#/";
        else leaveGoneItem();
      }
    }
    paintList();
    paintPanes();
    paintResult();
    paintConvo();
  };
  live.onopen = () => void refresh();
}

const busy = () => S.items.some((d) => d.status === "running") || S.messages.some((m) => m.status === "running");
setInterval(() => {
  if (busy()) void refresh();
}, 10_000);
let wakeTimer: ReturnType<typeof setTimeout> | null = null;
const wake = () => {
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    void refresh();
  }, 250);
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") wake();
});
window.addEventListener("online", wake);
window.addEventListener("focus", wake);

// ---- decisions ----
let decideSeq = 0;
async function decide(body: { decisions?: Record<string, Decision | null>; all?: Decision | null }) {
  const id = S.current;
  const v = S.view;
  if (!id || !v) return;
  const before = { ...v.decisions };
  // At once on the page; the server's answer confirms (or the old state comes back).
  if (body.all !== undefined) {
    v.decisions = {};
    if (body.all) for (const c of v.diff.changes) v.decisions[c.id] = body.all;
  } else {
    for (const [k, s] of Object.entries(body.decisions ?? {})) {
      if (s) v.decisions[k] = s;
      else delete v.decisions[k];
    }
  }
  S.decisionError = "";
  paintChanges();
  const seq = ++decideSeq;
  try {
    const r = await postJson<{ decisions: Record<string, Decision> }>(`api/items/${id}/decisions`, body);
    if (seq === decideSeq && S.current === id && S.view === v) {
      v.decisions = r.decisions;
      paintChanges();
    }
  } catch (err) {
    if (S.current !== id || S.view !== v) return;
    v.decisions = before;
    S.decisionError = err instanceof ApiError ? err.code : "internal";
    paintChanges();
  }
}

$("#changes-text").addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const b = target.closest<HTMLButtonElement>("button[data-act]");
  if (b) {
    const want = b.dataset.act as Decision;
    const id = b.dataset.id!;
    void decide({ decisions: { [id]: stateOf(id) === want ? null : want } });
    return;
  }
  const c = target.closest<HTMLElement>(".chg");
  if (!c) return;
  // A selection is not a click on the change.
  if (String(getSelection() ?? "").length) return;
  const id = c.dataset.id!;
  void decide({ decisions: { [id]: stateOf(id) === "accepted" ? "rejected" : "accepted" } });
});
$("#accept-all").addEventListener("click", () => void decide({ all: "accepted" }));
$("#reject-all").addEventListener("click", () => void decide({ all: "rejected" }));
$("#view-tabs").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-view]");
  if (!b) return;
  S.tab = b.dataset.view as "changes" | "final";
  paintResult();
});

// ---- events ----
// In the system bar the panel's language and theme hold, and change while the page is open.
addEventListener("space-bar", (e) => {
  const panel = (e as CustomEvent<{ lang: Lang; theme: Theme }>).detail;
  lang = panel.lang;
  theme = panel.theme;
  paint();
});
$("#langs").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-lang]");
  if (!b) return;
  lang = b.dataset.lang as Lang;
  save("humanize.lang", lang);
  paint();
});
$("#theme").addEventListener("click", () => {
  theme = ({ system: "light", light: "dark", dark: "system" } as const)[theme];
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  save("humanize.theme", theme);
  paintChrome();
});
$("#tabs").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-pane]");
  if (!b || b.disabled) return;
  S.pane = b.dataset.pane as Pane;
  paintPanes();
});
$("#new").addEventListener("click", () => {
  S.pane = "result";
  if (location.hash === "#/" || !location.hash) void openItem(null);
  else location.hash = "#/";
});
$("#items").addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("a[data-id]")) S.pane = "result";
});
for (const type of ["input", "change"]) {
  $("#form").addEventListener(type, () => {
    clearFormError();
    paintFormMeta();
  });
}
$("#messages").addEventListener("toggle", (e) => {
  const d = e.target as HTMLDetailsElement;
  const id = Number(d.dataset.id);
  if (!id) return;
  if (d.open) openSteps.add(id);
  else openSteps.delete(id);
}, true);

$<HTMLFormElement>("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (S.sending) return;
  const form = e.target as HTMLFormElement;
  const fd = new FormData(form);
  const text = String(fd.get("text") ?? "").trim();
  S.notice = "";
  if (!text) return showFormError("text_missing");
  if (Array.from(text).length > MAX_TEXT) return showFormError("text_too_long", String(MAX_TEXT));
  S.formError = "";
  S.sending = true;
  paintResult();
  const kind = String(fd.get("kind") ?? "other");
  const strength = String(fd.get("strength") ?? "standard");
  try {
    const model = String(fd.get("model") ?? "");
    const r = await postJson<{ item: Item }>("api/items", { text, kind, strength, sample: String(fd.get("sample") ?? ""), model });
    save("humanize.model", model);
    save("humanize.kind", kind);
    save("humanize.strength", strength);
    upsertItem(r.item);
    form.reset();
    setFormDefaults();
    S.sending = false;
    location.hash = `#/d/${r.item.id}`;
  } catch (err) {
    S.sending = false;
    showFormError(err instanceof ApiError ? err.code : "internal", err instanceof ApiError ? err.detail ?? "" : "");
  }
});

$<HTMLFormElement>("#composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const box = $<HTMLTextAreaElement>("#c-text");
  const text = box.value.trim();
  if (!S.current || S.sending) return;
  if (!text) {
    S.composerError = "message_empty";
    paintConvo();
    return;
  }
  const id = S.current;
  S.sending = true;
  S.composerError = "";
  S.composerErrorDetail = "";
  paintConvo();
  try {
    const model = $<HTMLSelectElement>("#c-model").value;
    const r = await postJson<{ message: Message }>(`api/items/${id}/messages`, { text, model });
    upsertMessage(r.message);
    box.value = "";
    picks.delete(id);
    const d = itemOf(id);
    if (d) d.model = model || null;
  } catch (err) {
    S.composerError = err instanceof ApiError ? err.code : "internal";
    S.composerErrorDetail = err instanceof ApiError ? err.detail ?? "" : "";
  }
  S.sending = false;
  paintConvo();
  paintResult();
});
$<HTMLTextAreaElement>("#c-text").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
  const force = e.metaKey || e.ctrlKey;
  if (!force && (e.shiftKey || e.altKey || coarse())) return;
  e.preventDefault();
  if (!$<HTMLButtonElement>("#c-send").disabled) $<HTMLFormElement>("#composer").requestSubmit();
});
$("#c-stop").addEventListener("click", async () => {
  if (!S.current) return;
  await api(`api/items/${S.current}/stop`, { method: "POST" }).catch(() => {});
});
// "Try again", in the result region or under the failed message.
document.addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-retry]");
  if (!b || !S.current) return;
  b.disabled = true;
  const id = S.current;
  try {
    const r = await api<{ message: Message }>(`api/items/${id}/retry`, { method: "POST" });
    upsertMessage(r.message);
    S.composerError = "";
  } catch (err) {
    S.composerError = err instanceof ApiError ? err.code : "internal";
  }
  paintResult();
  paintConvo();
});
$("#copy").addEventListener("click", async () => {
  if (!S.view) return;
  const text = finalText(S.view.diff, S.view.decisions);
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // Older browsers, or a frame without clipboard permission: a selected textarea.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
  }
  S.copied = ok ? "copied" : "copy_failed";
  paintResult();
  setTimeout(() => {
    S.copied = "";
    paintResult();
  }, 1600);
});
$("#download").addEventListener("click", (e) => {
  if (!S.view) e.preventDefault();
});
document.addEventListener("click", (e) => {
  const dl = $<HTMLDetailsElement>("#download");
  if (dl.open && !dl.contains(e.target as Node)) dl.open = false;
});
$("#delete").addEventListener("click", () => {
  S.confirming = true;
  paintResult();
  $<HTMLButtonElement>("#delete-no").focus();
});
$("#delete-no").addEventListener("click", () => {
  S.confirming = false;
  paintResult();
});
$("#delete-yes").addEventListener("click", async () => {
  const id = S.current;
  if (!id) return;
  deleting = id;
  try {
    await api(`api/items/${id}`, { method: "DELETE" });
    S.items = S.items.filter((d) => d.id !== id);
    location.hash = "#/";
  } catch (err) {
    deleting = null;
    S.confirming = false;
    S.composerError = err instanceof ApiError ? err.code : "internal";
    paint();
  }
});
window.addEventListener("resize", () => paintResult());
$<HTMLSelectElement>("#c-model").addEventListener("change", (e) => {
  if (S.current) picks.set(S.current, (e.target as HTMLSelectElement).value);
  S.composerError = "";
  paintConvo();
});
// Choices older than 30 s are asked for again when a picker is about to open.
for (const sel of ["#f-model", "#c-model"]) {
  for (const type of ["focus", "pointerdown"]) $(sel).addEventListener(type, () => {
    if (Date.now() - M.at > 30_000) void loadModels();
  });
}

function setFormDefaults() {
  for (const [name, fallback] of [["kind", "article"], ["strength", "standard"]] as const) {
    const v = load(`humanize.${name}`) ?? fallback;
    const input = document.querySelector<HTMLInputElement>(`#form input[name="${name}"][value="${v}"]`) ?? document.querySelector<HTMLInputElement>(`#form input[name="${name}"][value="${fallback}"]`);
    if (input) input.checked = true;
  }
  paintFormMeta();
}

window.addEventListener("hashchange", route);
setInterval(paintList, 60_000);
setFormDefaults();
paint();
void loadModels();
await loadItems();
route();
if (!location.hash.startsWith("#/d/")) paint();
openLive();
