/**
 * i18n - 轻量国际化模块
 * 支持 t(key, params) 翻译、tData(obj) 多语言 JSON 取值、语言切换
 */

import zhCN from './locales/zh-CN';
import enUS from './locales/en-US';

export type Locale = 'zh-CN' | 'en-US';

type NestedRecord = { [key: string]: string | NestedRecord };

const LOCALE_STORAGE_KEY = 'substitute_love_locale';

const locales: Record<Locale, NestedRecord> = {
  'zh-CN': zhCN as NestedRecord,
  'en-US': enUS as NestedRecord,
};

let currentLocale: Locale = 'zh-CN';

/** 初始化语言（从 localStorage 读取） */
export function initLocale(): void {
  const saved = localStorage.getItem(LOCALE_STORAGE_KEY) as Locale | null;
  if (saved && locales[saved]) {
    currentLocale = saved;
  }
}

/** 获取当前语言 */
export function getLocale(): Locale {
  return currentLocale;
}

/** 设置语言并持久化 */
export function setLocale(locale: Locale): void {
  if (!locales[locale]) return;
  currentLocale = locale;
  localStorage.setItem(LOCALE_STORAGE_KEY, locale);
}

/**
 * 根据 dot-path key 获取翻译字符串，支持 {param} 插值
 * 例：t('time.morning') => "早晨"
 * 例：t('game.dayLabel', { day: 5 }) => "第 5 天"
 */
export function t(key: string, params?: Record<string, string | number>): string {
  const dict = locales[currentLocale] || locales['zh-CN'];
  let value = getNestedValue(dict, key);
  if (value === undefined) {
    // 回退到中文
    value = getNestedValue(locales['zh-CN'], key);
  }
  if (value === undefined) {
    console.warn(`[i18n] Missing key: ${key}`);
    return key;
  }
  if (typeof value !== 'string') {
    console.warn(`[i18n] Key "${key}" is not a string`);
    return key;
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      value = value.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return value;
}

/**
 * 从多语言 JSON 对象中取当前语言的值
 * 例：tData({ zh: "你好", en: "Hello" }) => "Hello" (当 locale 为 en-US)
 * 如果传入普通字符串，直接返回（向后兼容）
 */
export function tData(obj: any): string {
  if (typeof obj === 'string') return obj;
  if (obj === null || obj === undefined) return '';
  if (typeof obj !== 'object') return String(obj);

  const langKey = currentLocale === 'en-US' ? 'en' : 'zh';
  if (obj[langKey] !== undefined) return String(obj[langKey]);
  // 回退到中文
  if (obj['zh'] !== undefined) return String(obj['zh']);
  // 回退到任何可用语言
  const keys = Object.keys(obj);
  if (keys.length > 0) return String(obj[keys[0]]);
  return '';
}

/**
 * 从多语言数组中取当前语言的值
 * 例：tDataArray(["学业", "Study"]) 或 tDataArray({ zh: ["a","b"], en: ["c","d"] })
 */
export function tDataArray(obj: any): string[] {
  if (Array.isArray(obj)) return obj;
  if (obj === null || obj === undefined) return [];
  if (typeof obj !== 'object') return [];

  const langKey = currentLocale === 'en-US' ? 'en' : 'zh';
  if (Array.isArray(obj[langKey])) return obj[langKey];
  if (Array.isArray(obj['zh'])) return obj['zh'];
  return [];
}

/** 检查当前语言是否为英文 */
export function isEnglish(): boolean {
  return currentLocale === 'en-US';
}

/** 检查当前语言是否为中文 */
export function isChinese(): boolean {
  return currentLocale === 'zh-CN';
}

/** 根据 dot-path 从嵌套对象中取值 */
function getNestedValue(obj: NestedRecord, path: string): string | undefined {
  const keys = path.split('.');
  let current: any = obj;
  for (const key of keys) {
    if (current === undefined || current === null) return undefined;
    current = current[key];
  }
  return typeof current === 'string' ? current : undefined;
}

/**
 * 批量替换 DOM 中带 data-i18n 属性的元素
 * <span data-i18n="ui.newGame">开始新游戏</span>
 * 支持 data-i18n-title 替换 title 属性
 * 支持 data-i18n-placeholder 替换 placeholder 属性
 */
export function translateDOM(): void {
  // 替换 textContent
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) {
      const text = t(key);
      if (text !== key) el.textContent = text;
    }
  });

  // 替换 innerHTML（用于包含 HTML 的翻译）
  document.querySelectorAll('[data-i18n-html]').forEach(el => {
    const key = el.getAttribute('data-i18n-html');
    if (key) {
      const text = t(key);
      if (text !== key) el.innerHTML = text;
    }
  });

  // 替换 title 属性
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title');
    if (key) {
      const text = t(key);
      if (text !== key) el.setAttribute('title', text);
    }
  });

  // 替换 placeholder 属性
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) {
      const text = t(key);
      if (text !== key) (el as HTMLInputElement).placeholder = text;
    }
  });

  // 替换 alt 属性
  document.querySelectorAll('[data-i18n-alt]').forEach(el => {
    const key = el.getAttribute('data-i18n-alt');
    if (key) {
      const text = t(key);
      if (text !== key) el.setAttribute('alt', text);
    }
  });

  // 更新 html lang
  document.documentElement.lang = currentLocale === 'en-US' ? 'en' : 'zh-CN';

  // 更新 document title
  const pageTitle = t('title.pageTitle');
  if (pageTitle !== 'title.pageTitle') {
    document.title = pageTitle;
  }
}
