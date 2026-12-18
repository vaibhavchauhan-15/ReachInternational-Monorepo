"use client";

const THEME_INIT_SCRIPT = `
(function() {
  try {
    var key = 'reachinternational-theme';
    var stored = localStorage.getItem(key);
    var dark = false;
    if (stored === 'dark') {
      dark = true;
    } else if (stored === 'light') {
      dark = false;
    } else {
      dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    var root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }

    var sbKey = 'reachinternational_sidebar_collapsed';
    var sbStored = localStorage.getItem(sbKey);
    var cookieMatch = document.cookie.match(/(?:^|;\\s*)reachinternational_sidebar_collapsed=(true|false)/);
    var isCollapsed = sbStored !== null ? sbStored === 'true' : (cookieMatch ? cookieMatch[1] === 'true' : false);

    if (isCollapsed) {
      root.classList.add('sidebar-collapsed');
      root.style.setProperty('--sidebar-width', '64px');
    } else {
      root.classList.remove('sidebar-collapsed');
      root.style.setProperty('--sidebar-width', '256px');
    }

    document.cookie = sbKey + '=' + isCollapsed + '; path=/; max-age=31536000; SameSite=Lax';

    var fsKey = 'reachinternational-font-scale';
    var fsStored = localStorage.getItem(fsKey);
    var fsPreset = (fsStored === 'small' || fsStored === 'large' || fsStored === 'medium') ? fsStored : 'medium';
    var fsScale = fsPreset === 'small' ? '0.92' : (fsPreset === 'large' ? '1.2' : '1');
    root.setAttribute('data-font-scale', fsPreset);
    root.style.setProperty('--font-scale', fsScale);
  } catch (e) {}
})();
`;

export function ThemeScript() {
  return (
    <script
      id="theme-script"
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
    />
  );
}
