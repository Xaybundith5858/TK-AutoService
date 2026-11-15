import 'vuetify/styles';
import '@mdi/font/css/materialdesignicons.css';
import { createVuetify } from 'vuetify';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// สีอ่านจาก tokens.css เพื่อให้มีแหล่งเดียว
export default () => createVuetify({
  theme: {
    defaultTheme: 'tk',
    themes: {
      tk: {
        dark: true,
        colors: {
          primary: css('--c-primary'), secondary: css('--c-muted'), accent: css('--c-accent'),
          background: css('--c-bg'), surface: css('--c-surface'), 'surface-bright': css('--c-surface-2'),
          'surface-variant': css('--c-surface-2'), 'on-surface-variant': css('--c-text'),
          'on-primary': '#ffffff', 'on-surface': css('--c-text'), 'on-background': css('--c-text'),
          success: css('--c-success'), warning: css('--c-warning'), error: css('--c-error'), info: css('--c-info'),
        },
        variables: {
          'border-color': '#ffffff', 'border-opacity': 0.09, 'high-emphasis-opacity': 0.95, 'medium-emphasis-opacity': 0.68,
          'hover-opacity': 0.05, 'activated-opacity': 0.14,
        },
      },
    },
  },
  defaults: {
    VBtn: { variant: 'flat', rounded: 'md' },
    VCard: { flat: true, border: true, rounded: 'lg' },
    VTextField: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary' },
    VTextarea: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary', rows: 2, autoGrow: true },
    VSelect: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary' },
    VAutocomplete: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary' },
    VCombobox: { variant: 'outlined', density: 'compact', hideDetails: 'auto', color: 'primary' },
    VSwitch: { color: 'primary', density: 'compact', hideDetails: true, inset: true },
    VCheckbox: { color: 'primary', density: 'compact', hideDetails: true },
    VChip: { size: 'small', variant: 'tonal', label: true },
    VTabs: { color: 'primary', density: 'comfortable' },
    VDialog: { scrollable: true },
    VTable: { density: 'comfortable' },
    VMenu: { offset: 4 },
    VTooltip: { location: 'top' },
  },
});
