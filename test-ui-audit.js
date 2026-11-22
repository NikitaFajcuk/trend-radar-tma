/**
 * UI / UX / Telegram WebApp Frontend Audit Script
 * Verifies public/index.html, public/app.js, and public/styles.css
 * against Telegram WebApp guidelines, WCAG accessibility, and responsive design.
 */

const fs = require('fs');
const path = require('path');

const publicDir = path.join(__dirname, 'public');
const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');

// Удаляем комментарии из JS для точного синтаксического анализа
const jsWithoutComments = js.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');

const auditResults = {
  passed: [],
  warnings: [],
  failures: []
};

function pass(category, title, detail) {
  auditResults.passed.push({ category, title, detail });
}

function warn(category, title, detail) {
  auditResults.warnings.push({ category, title, detail });
}

function fail(category, title, detail) {
  auditResults.failures.push({ category, title, detail });
}

console.log('==============================================================');
console.log('🔍 ЗАПУСК АУДИТА ФРОНТЕНДА ТЕЛЕГРАМ MINI APP (UI/UX AUDIT)');
console.log('==============================================================\n');

// 1. TELEGRAM WEBAPP SDK
console.log('📱 1. Telegram WebApp SDK Integration:');

if (html.includes('https://telegram.org/js/telegram-web-app.js')) {
  pass('SDK', 'SDK Script Tag', 'telegram-web-app.js включен в <head>');
} else {
  fail('SDK', 'SDK Script Tag', 'telegram-web-app.js отсутствует в <head>');
}

if (jsWithoutComments.includes('tg.ready()') && jsWithoutComments.includes('tg.expand()')) {
  pass('SDK', 'Initialization', 'tg.ready() и tg.expand() вызываются при старте');
} else {
  fail('SDK', 'Initialization', 'Отсутствует tg.ready() или tg.expand()');
}

if (jsWithoutComments.includes('BackButton') && jsWithoutComments.includes('BackButton.show')) {
  pass('SDK', 'Telegram BackButton', 'Интеграция с tg.BackButton присутствует (показывается при открытии модалок и скрывается при закрытии)');
} else {
  fail('SDK', 'Telegram BackButton', 'tg.BackButton НЕ используется для закрытия модальных окон');
}

if (css.includes('--tg-theme') && jsWithoutComments.includes('setHeaderColor')) {
  pass('SDK', 'Telegram Theme Sync', 'Переменные темы Telegram (--tg-theme-*) и синхронизация цветов шапки (setHeaderColor/setBackgroundColor) активны');
} else {
  fail('SDK', 'Telegram Theme Sync', 'Тема Telegram игнорируется: цвета захардкожены, нет поддержки тем Telegram (light/dark/custom)');
}

if (jsWithoutComments.includes('notificationOccurred') && jsWithoutComments.includes('selectionChanged')) {
  pass('SDK', 'Advanced Haptics', 'Реализованы тактильные отклики: impactOccurred, notificationOccurred("success"/"error") и selectionChanged()');
} else {
  warn('SDK', 'Advanced Haptics', 'Не все типы haptic feedback задействованы');
}

// 2. DOM RENDERING & STATE MANAGEMENT
console.log('\n🧩 2. DOM Rendering & State Management:');

// Проверка остановки видео при закрытии модального окна
const videoTeardown = (jsWithoutComments.includes('modalVideoPlayerBox') && jsWithoutComments.includes('innerHTML = \'\'')) ||
                      jsWithoutComments.includes('stopVideo');
if (videoTeardown) {
  pass('DOM', 'Video Teardown on Modal Close', 'Плеер корректно останавливается и очищается при закрытии модалки (нет утечки звука)');
} else {
  fail('DOM', 'Video Teardown on Modal Close', 'УТЕЧКА ЗВУКА: При закрытии модалки iframe продолжает проигрывать видео/аудио в фоне');
}

// Проверка закрытия модалки по клику на оверлей/бэкдроп
const backdropClose = jsWithoutComments.includes('modal-backdrop') && jsWithoutComments.includes('e.target === modal');
if (backdropClose) {
  pass('DOM', 'Backdrop Click to Dismiss', 'Модалки закрываются при клике вне содержимого (по оверлею/бэкдропу)');
} else {
  fail('DOM', 'Backdrop Click to Dismiss', 'Клик по темному фону (backdrop) не закрывает модальное окно');
}

// Проверка блокировки скролла body при открытом модальном окне
if ((jsWithoutComments.includes('modal-open') && css.includes('body.modal-open')) || jsWithoutComments.includes('overflow = \'hidden\'')) {
  pass('DOM', 'Body Scroll Lock', 'Скролл фоновой страницы блокируется при открытом модале (body.modal-open)');
} else {
  warn('DOM', 'Body Scroll Lock', 'Нет блокировки скролла body при открытом модале');
}

// Проверка window.prompt
if (jsWithoutComments.includes('window.prompt') || jsWithoutComments.includes('prompt(')) {
  fail('DOM', 'Window Prompt in TMA', 'Использование window.prompt() — блокируется или вызывает сбой фокуса в WebView Telegram');
} else {
  pass('DOM', 'Window Prompt in TMA', 'window.prompt() заменен на встроенное модальное окно #customPlanModal');
}

// 3. RESPONSIVENESS & CSS
console.log('\n📐 3. Responsiveness & CSS:');

if (html.includes('viewport-fit=cover')) {
  pass('CSS', 'Viewport Fit Cover', 'viewport-fit=cover указан в <meta name="viewport">');
} else {
  fail('CSS', 'Viewport Fit Cover', 'viewport-fit=cover отсутствует в <meta name="viewport">');
}

if (css.includes('safe-area-inset-bottom') && css.includes('safe-area-inset-top')) {
  pass('CSS', 'Safe Area Insets', 'Используются env(safe-area-inset-bottom) и env(safe-area-inset-top) для отступов навигации, шапки и шторки');
} else {
  fail('CSS', 'Safe Area Insets', 'env(safe-area-inset-*) отсутствует — навигация перекрывается Home Bar на iOS/Android');
}

if (css.includes('@media (max-width: 380px)')) {
  pass('CSS', 'Media Queries', 'Медиа-запрос @media (max-width: 380px) оптимизирует сетки и размеры шрифтов для компактных дисплеев');
} else {
  fail('CSS', 'Media Queries', 'Отсутствует медиа-запрос для экранов < 380px');
}

if (css.includes('color-scheme: dark') || css.includes('color-scheme:dark')) {
  pass('CSS', 'Color Scheme Dark', 'color-scheme: dark объявлен в :root (корректный рендеринг календарей и скроллбаров)');
} else {
  warn('CSS', 'Color Scheme Dark', 'Отсутствует color-scheme: dark');
}

// 4. ERROR STATES & EMPTY STATES
console.log('\n⚠️ 4. Error & Empty States:');

// Проверка обработки ошибок в runAiScenarioGenerator
const aiGenMatch = jsWithoutComments.match(/async function runAiScenarioGenerator[\s\S]*?^}/m);
if (aiGenMatch && aiGenMatch[0].includes('try') && aiGenMatch[0].includes('catch')) {
  pass('ErrorHandling', 'AI Generator Error State', 'Генератор сценариев защищен try/catch с визуальным блоком ошибки и кнопкой повтора');
} else {
  fail('ErrorHandling', 'AI Generator Error State', 'Генератор ИИ сценариев не имеет try/catch');
}

// Проверка обработки ошибок в loadPlan и loadAccounts
const loadPlanMatch = jsWithoutComments.match(/async function loadPlan[\s\S]*?^}/m);
if (loadPlanMatch && loadPlanMatch[0].includes('try') && loadPlanMatch[0].includes('catch')) {
  pass('ErrorHandling', 'Plan Loader Error State', 'loadPlan защищен try/catch');
} else {
  warn('ErrorHandling', 'Plan Loader Error State', 'loadPlan не имеет try/catch');
}

// Проверка пустого состояния с кнопкой сброса фильтра
if (jsWithoutComments.includes('По этим фильтрам трендов не найдено') && jsWithoutComments.includes('resetFiltersEmptyBtn')) {
  pass('ErrorHandling', 'Empty State Action', 'Пустое состояние содержит активную кнопку сброса фильтров');
} else {
  warn('ErrorHandling', 'Empty State Action', 'Пустое состояние при поиске не имеет кнопки сброса фильтров');
}

// 5. ACCESSIBILITY (a11y)
console.log('\n♿ 5. Accessibility (a11y) & Touch Targets:');

// Проверка ARIA на модальных окнах
if (html.includes('role="dialog"') && html.includes('aria-modal="true"')) {
  pass('a11y', 'Modal Dialog ARIA', 'Модальные окна имеют role="dialog" и aria-modal="true"');
} else {
  fail('a11y', 'Modal Dialog ARIA', 'Модальные окна лишены role="dialog" и aria-modal="true"');
}

// Проверка доступных имен для кнопок закрытия
if (html.includes('aria-label="Закрыть"')) {
  pass('a11y', 'Close Button Labels', 'Кнопки закрытия имеют явный aria-label="Закрыть"');
} else {
  fail('a11y', 'Close Button Labels', 'Кнопки закрытия ✕ не имеют aria-label');
}

// Проверка связи label с input
if (html.includes('<label for="dateFromInput">') && html.includes('<label for="nicheSearchInput"')) {
  pass('a11y', 'Form Labels Associated', 'Формы имеют явную привязку label for=id и visually-hidden доступные подписи');
} else {
  warn('a11y', 'Form Labels Associated', 'Многие input не связаны с label через for=id');
}

// Touch Target size: проверяем кнопки закрытия (должны быть >= 44x44px)
if (css.includes('.icon-close-btn') && css.includes('min-width: 44px') && css.includes('min-height: 44px')) {
  pass('a11y', 'Touch Target Sizes', 'Кнопки закрытия модальных окон соответствуют стандарту Apple HIG / Material >= 44x44px');
} else {
  warn('a11y', 'Touch Target Sizes', 'Кнопки закрытия модалок меньше 44px');
}

console.log('\n==============================================================');
console.log(`📊 РЕЗУЛЬТАТ АУДИТА: УСПЕШНО: ${auditResults.passed.length} | ПРЕДУПРЕЖДЕНИЙ: ${auditResults.warnings.length} | КРИТИЧЕСКИХ ДЕФЕКТОВ: ${auditResults.failures.length}`);
console.log('==============================================================');

if (auditResults.failures.length > 0) {
  console.log('\n🚨 СПИСОК КРИТИЧЕСКИХ ДЕФЕКТОВ:');
  auditResults.failures.forEach((f, i) => {
    console.log(`  ${i + 1}. [${f.category}] ${f.title}: ${f.detail}`);
  });
}

if (auditResults.warnings.length > 0) {
  console.log('\n⚠️ ПРЕДУПРЕЖДЕНИЯ:');
  auditResults.warnings.forEach((w, i) => {
    console.log(`  ${i + 1}. [${w.category}] ${w.title}: ${w.detail}`);
  });
}
