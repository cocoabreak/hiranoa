import type { Locale } from "$lib/i18n/index.svelte";
import { readingMessages } from "$lib/i18n/reading";

function button(label: string, path: string) {
  const el = document.createElement("button");
  el.type = "button";
  el.title = label;
  el.setAttribute("aria-label", label);
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("viewBox", "0 0 20 20");
  const chevron = document.createElementNS(ns, "path");
  chevron.setAttribute("d", path);
  icon.append(chevron);
  el.append(icon);
  return el;
}

export function tableControls(locale: Locale, number: number) {
  const labels = readingMessages[locale].table;
  const bar = document.createElement("div");
  // 初回の再レイアウトを抑え、実測後に高さが足りない場合だけ追従を外す。
  bar.className = "table-scroll-bar is-sticky";
  bar.dir = "ltr";
  bar.lang = locale;
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", labels.controls(number));
  const heading = document.createElement("span");
  heading.setAttribute("aria-hidden", "true");
  // CSS で表示し、表をまたぐ選択や本文の textContent に UI の文字を入れない。
  heading.dataset.label = labels.heading;
  const actions = document.createElement("div");
  const left = button(labels.left, "M12.5 4.5 7 10l5.5 5.5");
  const right = button(labels.right, "M7.5 4.5 13 10l-5.5 5.5");
  actions.append(left, right);
  bar.append(heading, actions);
  return { bar, left, right, name: labels.region(number) };
}

export function enableDirection(button: HTMLButtonElement, enabled: boolean) {
  const disabled = button.hasAttribute("aria-disabled");
  if (disabled === !enabled) return;
  // 端に到達したボタン自身にはフォーカスを残す。
  if (enabled) {
    button.removeAttribute("aria-disabled");
    button.removeAttribute("tabindex");
  } else {
    button.setAttribute("aria-disabled", "true");
    button.tabIndex = -1;
  }
}
