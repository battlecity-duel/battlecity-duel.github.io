"use strict";
const AppColors = {
  brave: {name:"비욘드 더 브레이브", bg:"#101012", panel:"#1f171a", fg:"#fff7f6", accent:"#ff7178", mute:"#cbbfc0", line:"#634044", hero:"#5a1b21", shade:"#281519", overlay:"#101012d9", card:"#171416e8"},
  pukey: {name:"PUKEY GODDESS SHOT TRICK", bg:"#110D18", panel:"#261B3D", fg:"#F2E5EE", accent:"#F591D9", mute:"#D9C7E5", line:"#57338D", hero:"#57338D", shade:"#261B3D", overlay:"#110D18D9", card:"#261B3DE8"}
};
const APP_THEME_KEY="duelpocket-app-theme";
function validTheme(value) { return value === "pukey" || value === "moonlight" ? "pukey" : "brave"; }
function readAppTheme() {
  try { if (window.Pocket && typeof window.Pocket.getAppTheme === "function") return validTheme(window.Pocket.getAppTheme()); } catch (_) {}
  let stored;
  try { stored = localStorage.getItem(APP_THEME_KEY); } catch (_) {}
  const theme = validTheme(stored);
  if (stored === "moonlight") {
    try { localStorage.setItem(APP_THEME_KEY, theme); } catch (_) {}
  }
  return theme;
}
let appTheme = readAppTheme();
function appColors() { return AppColors[appTheme]; }
function applyAppTheme(value, persist = true) {
  appTheme = validTheme(value);
  document.documentElement.dataset.theme = appTheme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = appColors().bg;
  if (persist) {
    try { localStorage.setItem(APP_THEME_KEY, appTheme); } catch (_) {}
    try { if (window.Pocket && typeof window.Pocket.setAppTheme === "function") window.Pocket.setAppTheme(appTheme); } catch (_) {}
  }
}
applyAppTheme(appTheme, false);
window.addEventListener("storage", function(e) { if (e.key === APP_THEME_KEY && !window.Pocket) { applyAppTheme(e.newValue, false); updateThemeButtons(); } });
function updateThemeButtons() {
  document.querySelectorAll(".theme-choice[data-theme-key]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.themeKey===appTheme)));
}
function themeSettings() {
  const choices = div("theme-choices");
  for (const key of Object.keys(AppColors)) {
    const c = AppColors[key], swatch = div("theme-swatch");
    swatch.style.background = key === "pukey"
      ? "linear-gradient(135deg,#110D18 12%,#57338D 56%,#F591D9 90%)"
      : "linear-gradient(135deg,"+c.bg+" 48%,"+c.accent+" 49%)";
    const button = btn(c.name+(key==="brave"?" (기본)":""), () => { applyAppTheme(key); updateThemeButtons(); });
    button.classList.add("theme-choice"); button.dataset.themeKey=key; button.setAttribute("aria-pressed", String(key===appTheme)); button.prepend(swatch); choices.append(button);
  }
  return box(h("앱 테마"), hint("앱 화면 색상을 변경합니다. 기존 기록과 덱 디자인은 그대로 유지됩니다."), choices);
}
function idColorMode(p) {
  if (p.colorMode === "문라이트") return AppColors.pukey.name;
  if (["앱 테마 따라가기", "비욘드 더 브레이브", AppColors.pukey.name, "직접 설정"].includes(p.colorMode)) return p.colorMode;
  return p.accent || p.fg ? "직접 설정" : "앱 테마 따라가기";
}
function idColors(p) {
  const mode = idColorMode(p), theme = mode === AppColors.pukey.name ? AppColors.pukey : mode === "비욘드 더 브레이브" ? AppColors.brave : appColors();
  return Object.assign({}, theme, mode === "직접 설정" ? {accent:p.accent || theme.accent, fg:p.fg || theme.fg} : {});
}
function idColorControls(p, paint) {
  p.colorMode = idColorMode(p);
  const initial = idColors(p);
  if (!p.accent) p.accent = initial.accent;
  if (!p.fg) p.fg = initial.fg;
  const mode = field(p,"colorMode","민증 색상 테마",["앱 테마 따라가기","비욘드 더 브레이브",AppColors.pukey.name,"직접 설정"],paint);
  const custom = (key,label) => field(p,key,label,"color",() => {p.colorMode="직접 설정"; mode.querySelector("select").value=p.colorMode; return paint();});
  return box(h("민증 색상"),mode,details("직접 색상 선택",grid(custom("accent","강조색"),custom("fg","글자색"))),hint("테마를 선택하면 강조색과 글자색이 함께 적용됩니다. 직접 선택한 색상은 별도로 보존됩니다."));
}
