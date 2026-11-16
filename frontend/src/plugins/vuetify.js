import 'vuetify/styles';
import '@mdi/font/css/materialdesignicons.css';
import { createVuetify } from 'vuetify';

// ธีม: มืด (ค่าเริ่มต้น เจ้าของเลือก B) / สว่าง — สีอ่านจาก tokens.css แหล่งเดียว
// อ่านค่าทั้งสองชุดโดยสลับ data-theme ชั่วคราว แล้วคืนเป็นธีมที่เครื่องนี้เลือกไว้
export const THEME_KEY = 'tk_theme';
export const savedTheme = () => { try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } };
export function applyThemeAttr(name) {
  if (name === 'light') document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
}

function readTheme(name) {
  applyThemeAttr(name);
  const st = getComputedStyle(document.documentElement);
  const css = (v) => st.getPropertyValue(v).trim();
  const dark = name === 'dark';
  return {
    dark,
    colors: {
      primary: css('--c-primary'), secondary: css('--c-muted'), accent: css('--c-accent'),
      background: css('--c-bg'), surface: css('--c-surface'), 'surface-bright': css('--c-surface-2'),
      'surface-variant': css('--c-surface-2'), 'on-surface-variant': css('--c-text'),
      'on-primary': '#ffffff', 'on-surface': css('--c-text'), 'on-background': css('--c-text'),
      success: css('--c-success'), warning: css('--c-warning'), error: css('--c-error'), info: css('--c-info'),
    },
    variables: {
      'border-color': dark ? '#ffffff' : '#101828', 'border-opacity': dark ? 0.09 : 0.12,
      'high-emphasis-opacity': dark ? 0.95 : 0.9, 'medium-emphasis-opacity': dark ? 0.68 : 0.65,
      'hover-opacity': dark ? 0.05 : 0.04, 'activated-opacity': dark ? 0.14 : 0.1,
    },
  };
}

export default () => {
  const themes = { light: readTheme('light'), dark: readTheme('dark') };
  const start = savedTheme();
  applyThemeAttr(start);
  return createVuetify({
    theme: { defaultTheme: start, themes },
    defaults: {
      VBtn: { variant: 'flat', rounded: 'md' },
      VCard: { flat: true, border: true, rounded: 'lg' },
      VTextField: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary' },
      VTextarea: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary', rows: 2, autoGrow: true },
      VSelect: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary' },
      VAutocomplete: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary', clearable: true },
      VCombobox: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary', clearable: true },
      VSwitch: { color: 'primary', density: 'compact', hideDetails: true, inset: true },
      VCheckbox: { color: 'primary', density: 'compact', hideDetails: true },
      VChip: { size: 'small', variant: 'tonal', label: true },
      VTabs: { color: 'primary', density: 'comfortable' },
      VDialog: { scrollable: true, persistent: true }, // คลิกนอกกรอบไม่ปิด ข้อมูลที่กรอกไม่หาย · dialog ดูอย่างเดียวใส่ class dlg-view + :persistent="false"
      VTable: { density: 'comfortable' },
      VMenu: { offset: 4 },
      VTooltip: { location: 'top' },
      VSnackbar: { location: 'top', timeout: 4000 },
    },
  });
};
