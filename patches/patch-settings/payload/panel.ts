import type { PatchBridge, SettingsView } from '../../../src/payload-kit/bridge.js';
import { currentLocale } from '../../../src/payload-kit/i18n.js';
import type { ModelCatalog } from '../../../src/payload-kit/model-catalog.js';
import type {
  JsonValue,
  LocalizedText,
  SettingDef,
  UnitCatalogEntry,
} from '../../../src/payload-kit/settings.js';
import { h } from './dom.js';
import { pagesForCatalog } from './pages.js';
import type { Strings } from './strings.js';

const DEBOUNCE_MS = 600;
const SAVED_MS = 2000;

export interface PanelInput {
  view: SettingsView;
  bridge: PatchBridge;
  strings: Strings;
  clientVersion: string;
  /** Class string of the host's content frame, so the section shares its width and padding. */
  frameClass: string;
}

export interface Panel {
  root: HTMLElement;
  /** Move a newer view into the existing controls without rebuilding them. */
  update(view: SettingsView): void;
  /** Show one page of the section; unknown ids fall back to the first page. */
  showPage(pageId: string): void;
  /** Re-read the model catalog for dynamic model selects. */
  refreshModelCatalog(): void;
  dispose(): void;
}

/** Pushes one aspect of a view into the DOM it owns. */
type Setter = (view: SettingsView) => void;

interface UnitRow {
  unitSwitch: HTMLElement;
  fields: HTMLElement;
  setters: Setter[];
}

const text = (localized: LocalizedText): string => localized[currentLocale()];
const valueOf = (view: SettingsView, key: string): JsonValue | undefined => view.state.values[key];
const isOn = (view: SettingsView, unit: string): boolean => view.state.flags[unit] === true;

/** Build the whole section once; later state changes only move values into the existing controls. */
export function buildPanel(input: PanelInput): Panel {
  const { strings, bridge } = input;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const rows = new Map<string, UnitRow>();
  let currentView = input.view;
  let modelCatalog: ModelCatalog = { providers: [] };

  const later = (run: () => void, ms: number): void => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
  };

  const writeValue = (key: string, value: unknown): Promise<SettingsView> =>
    bridge.updateSettings({ values: { [key]: value } });

  const writeUnit = (unit: string, enabled: boolean): Promise<SettingsView> =>
    bridge.updateSettings({ units: { [unit]: enabled } });

  /** Run one write, then show the outcome next to the control that asked for it. */
  const commit = (feedback: HTMLElement, run: () => Promise<SettingsView>): void => {
    run().then(
      (next) => {
        update(next);
        feedback.dataset.state = 'saved';
        feedback.textContent = strings.saved;
        later(() => {
          if (feedback.dataset.state === 'saved') feedback.textContent = '';
        }, SAVED_MS);
      },
      (error: unknown) => {
        feedback.dataset.state = 'error';
        feedback.textContent = messageOf(error);
      },
    );
  };

  function update(view: SettingsView): void {
    currentView = view;
    for (const unit of view.catalog) {
      const row = rows.get(unit.id);
      if (!row) continue;
      const enabled = isOn(view, unit.id);
      row.unitSwitch.setAttribute('aria-checked', String(enabled));
      row.fields.hidden = !enabled || unit.settings.length === 0;
      for (const set of row.setters) set(view);
    }
    renderProblems(view.problems);
  }

  function refreshModelCatalog(): void {
    void bridge.getModelCatalog().then(
      (next) => {
        modelCatalog = next && Array.isArray(next.providers) ? next : { providers: [] };
        update(currentView);
      },
      () => undefined,
    );
  }

  /** A switch is a button whose `aria-checked` attribute is its only state; CSS draws the track and thumb. */
  const switchButton = (
    label: string,
    feedback: HTMLElement,
    toggle: (on: boolean) => Promise<SettingsView>,
  ): HTMLButtonElement => {
    const button = h('button', {
      class: 'zp-switch',
      attrs: { type: 'button', role: 'switch', 'aria-label': label, 'aria-checked': 'false' },
    });
    button.addEventListener(
      'click',
      () => void commit(feedback, () => toggle(button.getAttribute('aria-checked') !== 'true')),
    );
    return button;
  };

  const feedbackOf = (): HTMLElement => h('p', { class: 'zp-feedback', attrs: { role: 'status' } });

  /** A text control saves shortly after typing stops, and at once when it loses focus. */
  const wireText = (
    field: HTMLInputElement | HTMLTextAreaElement,
    key: string,
    feedback: HTMLElement,
  ): void => {
    let pending: ReturnType<typeof setTimeout> | undefined;
    const flush = (): void => {
      if (pending === undefined) return;
      clearTimeout(pending);
      pending = undefined;
      void commit(feedback, () => writeValue(key, field.value));
    };
    field.addEventListener('input', () => {
      if (pending !== undefined) clearTimeout(pending);
      pending = setTimeout(flush, DEBOUNCE_MS);
    });
    field.addEventListener('blur', flush);
  };

  /** Offers the declared default, but only while the value differs from it. */
  const resetButton = (
    setting: SettingDef,
    row: UnitRow,
    feedback: HTMLElement,
    settings: readonly SettingDef[],
  ): HTMLElement | null => {
    if (setting.default === undefined || setting.kind === 'secret' || setting.kind === 'toggle') return null;
    const button = h(
      'button',
      { class: 'zp-button zp-button-ghost', attrs: { type: 'button', title: strings.reset } },
      strings.reset,
    );
    button.addEventListener(
      'click',
      () =>
        void commit(feedback, () =>
          bridge.updateSettings({ values: changeValues(setting, setting.default, settings) }),
        ),
    );
    row.setters.push((view) => {
      button.hidden = valueOf(view, setting.key) === setting.default;
    });
    return button;
  };

  /** A scalar setting as text for an input; anything structured (which no current kind produces) is shown as JSON. */
  const asText = (value: JsonValue | undefined): string => {
    if (typeof value === 'string') return value;
    return value === undefined || value === null ? '' : JSON.stringify(value);
  };

  const setValueOutside = (
    field: HTMLInputElement | HTMLTextAreaElement,
    view: SettingsView,
    key: string,
  ): void => {
    if (document.activeElement !== field) field.value = asText(valueOf(view, key));
  };

  function changeValues(
    setting: SettingDef,
    value: unknown,
    settings: readonly SettingDef[],
  ): Record<string, unknown> {
    const values: Record<string, unknown> = { [setting.key]: value };
    if (!setting.optionsFrom) return values;
    const dependent = new Set<string>();
    let grew = true;
    while (grew) {
      grew = false;
      for (const candidate of settings) {
        if (candidate.key === setting.key || dependent.has(candidate.key)) continue;
        if ((candidate.dependsOn ?? []).some((key) => key === setting.key || dependent.has(key))) {
          dependent.add(candidate.key);
          grew = true;
        }
      }
    }
    for (const key of dependent) {
      const target = settings.find((candidate) => candidate.key === key);
      values[key] = typeof target?.default === 'string' ? target.default : '';
    }
    return values;
  }

  function modelOptionsFor(setting: SettingDef, view: SettingsView): Array<{ value: string; label: string }> {
    const source = setting.optionsFrom;
    if (!source) return [];
    if (source === 'model-provider') {
      return modelCatalog.providers.map((provider) => ({
        value: provider.providerId,
        label:
          provider.providerName && provider.providerName !== provider.providerId
            ? `${provider.providerName} (${provider.providerId})`
            : provider.providerId,
      }));
    }
    const providerKey = setting.dependsOn?.[0] ?? '';
    const providerId = asText(valueOf(view, providerKey));
    const provider = modelCatalog.providers.find((item) => item.providerId === providerId);
    if (!provider) return [];
    if (source === 'model') {
      return provider.models.map((model) => ({ value: model.modelId, label: model.modelId }));
    }
    const modelKey = setting.dependsOn?.[1] ?? '';
    const modelId = asText(valueOf(view, modelKey));
    const model = provider.models.find((item) => item.modelId === modelId);
    return (model?.reasoningLevels ?? []).map((level) => ({ value: level, label: level }));
  }

  function buildField(setting: SettingDef, row: UnitRow, settings: readonly SettingDef[]): HTMLElement {
    const feedback = feedbackOf();
    const control = h('div', { class: 'zp-control' });
    const id = `zp-setting-${setting.key.replace(/[^a-z0-9-]/g, '-')}`;
    const describedBy = setting.description ? `${id}-desc` : undefined;
    const attrs = { id, 'aria-describedby': describedBy };

    switch (setting.kind) {
      case 'toggle': {
        const button = switchButton(text(setting.label), feedback, (on) => writeValue(setting.key, on));
        for (const [name, value] of Object.entries(attrs)) button.setAttribute(name, value!);
        control.append(button);
        row.setters.push((view) =>
          button.setAttribute('aria-checked', String(valueOf(view, setting.key) === true)),
        );
        break;
      }
      case 'select': {
        const dynamic = Boolean(setting.optionsFrom);
        const select = h(
          'select',
          { class: 'zp-select', attrs },
          ...(!dynamic
            ? (setting.options ?? []).map((option) =>
                h('option', { attrs: { value: option.value } }, text(option.label)),
              )
            : []),
        );
        let lastOptions = '';
        const rebuild = (view: SettingsView): void => {
          const selected = asText(valueOf(view, setting.key));
          if (dynamic) {
            const options = modelOptionsFor(setting, view);
            const signature = JSON.stringify([selected, options]);
            if (signature !== lastOptions) {
              lastOptions = signature;
              const entries = [
                {
                  value: '',
                  label: setting.emptyLabel ? text(setting.emptyLabel) : strings.choose,
                },
                ...options,
              ];
              if (selected && !entries.some((item) => item.value === selected)) {
                entries.push({ value: selected, label: `${selected}${strings.current}` });
              }
              select.replaceChildren(
                ...entries.map((entry) => h('option', { attrs: { value: entry.value } }, entry.label)),
              );
            }
          }
          if (select.value !== selected) select.value = selected;
        };
        select.addEventListener('change', () => {
          const values = changeValues(setting, select.value, settings);
          void commit(feedback, () => bridge.updateSettings({ values }));
        });
        control.append(h('div', { class: 'zp-select-wrap' }, select));
        row.setters.push(rebuild);
        break;
      }
      case 'number': {
        const input = h('input', {
          class: 'zp-input',
          attrs: { ...attrs, type: 'number', min: setting.min, max: setting.max, step: 'any' },
        });
        input.addEventListener(
          'change',
          () => void commit(feedback, () => writeValue(setting.key, Number(input.value))),
        );
        control.append(input);
        row.setters.push((view) => setValueOutside(input, view, setting.key));
        break;
      }
      case 'textarea': {
        const area = h('textarea', {
          class: 'zp-textarea',
          attrs: { ...attrs, rows: 4, spellcheck: 'false' },
        });
        wireText(area, setting.key, feedback);
        control.append(area);
        row.setters.push((view) => setValueOutside(area, view, setting.key));
        break;
      }
      case 'secret': {
        // The value is write-only: the page only ever learns whether a secret is set.
        const input = h('input', {
          class: 'zp-input',
          attrs: { ...attrs, type: 'password', autocomplete: 'off', spellcheck: 'false' },
        });
        const state = h('span', { class: 'zp-badge zp-tag' });
        const save = h('button', { class: 'zp-button', attrs: { type: 'button' } }, strings.save);
        const clear = h('button', { class: 'zp-button', attrs: { type: 'button' } }, strings.clear);
        const saved = (view: SettingsView): SettingsView => {
          input.value = '';
          return view;
        };
        save.addEventListener('click', () => {
          if (input.value)
            void commit(feedback, () => bridge.setSecret(setting.key, input.value).then(saved));
        });
        clear.addEventListener('click', () => {
          input.value = '';
          void commit(feedback, () => bridge.clearSecret(setting.key));
        });
        control.append(h('div', { class: 'zp-row' }, input, save, clear, state));
        row.setters.push((view) => {
          const set = view.secretsSet.includes(setting.key);
          state.textContent = set ? strings.secretSet : strings.secretUnset;
          input.placeholder = set ? strings.secretPlaceholder : strings.secretUnset;
          clear.disabled = !set;
        });
        break;
      }
      default: {
        const input = h('input', {
          class: 'zp-input',
          attrs: { ...attrs, type: 'text', spellcheck: 'false', placeholder: setting.placeholder },
        });
        wireText(input, setting.key, feedback);
        control.append(input);
        row.setters.push((view) => setValueOutside(input, view, setting.key));
      }
    }

    control.append(feedback);
    return h(
      'div',
      { class: 'zp-field', dataset: { zpSetting: setting.key } },
      h(
        'div',
        { class: 'zp-field-text' },
        h(
          'div',
          { class: 'zp-field-label' },
          h('label', { attrs: { for: id } }, text(setting.label)),
          resetButton(setting, row, feedback, settings),
        ),
        setting.description
          ? h('p', { class: 'zp-field-desc', attrs: { id: `${id}-desc` } }, text(setting.description))
          : null,
      ),
      control,
    );
  }

  function buildUnit(unit: UnitCatalogEntry): HTMLElement {
    const feedback = feedbackOf();
    const row: UnitRow = {
      unitSwitch: switchButton(text(unit.title), feedback, (on) => writeUnit(unit.id, on)),
      fields: h('div', { class: 'zp-fields', attrs: { hidden: true } }),
      setters: [],
    };
    rows.set(unit.id, row);
    for (const setting of unit.settings) row.fields.append(buildField(setting, row, unit.settings));
    const title = h('h3', { class: 'zp-unit-title' }, text(unit.title));
    if (unit.experimental) title.append(h('span', { class: 'zp-badge zp-tag' }, strings.experimental));
    return h(
      'section',
      { class: 'zp-unit', dataset: { zpUnit: unit.id } },
      h(
        'div',
        { class: 'zp-unit-head' },
        h('div', undefined, title, h('p', { class: 'zp-unit-desc' }, text(unit.description))),
        h('div', { class: 'zp-action' }, row.unitSwitch, feedback),
      ),
      row.fields,
    );
  }

  const problems = h('div', { class: 'zp-problems', attrs: { role: 'alert', hidden: true } });
  function renderProblems(messages: string[]): void {
    problems.replaceChildren(
      h('p', undefined, strings.problemsTitle),
      h('ul', undefined, ...messages.map((message) => h('li', undefined, message))),
    );
    problems.hidden = messages.length === 0;
  }

  const pages = pagesForCatalog(input.view.catalog);
  const heading = h('h2', undefined, text(pages[0]!.def.label));
  const pageRoots = new Map<string, HTMLElement>();
  for (const page of pages) {
    pageRoots.set(
      page.def.id,
      h(
        'div',
        { class: 'zp-page', dataset: { zpSettingsPageContent: page.def.id } },
        ...page.units.map(buildUnit),
      ),
    );
  }
  function showPage(pageId: string): void {
    const def = pages.find((page) => page.def.id === pageId)?.def ?? pages[0]!.def;
    heading.textContent = text(def.label);
    for (const [id, page] of pageRoots) page.hidden = id !== def.id;
  }

  const head = h(
    'header',
    { class: 'zp-head' },
    heading,
    h('span', { class: 'zp-badge' }, `zcode-patches ${input.view.version} · ZCode ${input.clientVersion}`),
  );
  const root = h(
    'section',
    { attrs: { 'data-zp-settings-panel': true, 'aria-label': strings.heading } },
    h(
      'div',
      { class: input.frameClass },
      h('div', { class: 'zp-panel' }, head, problems, ...pageRoots.values()),
    ),
  );

  showPage(pages[0]!.def.id);
  update(input.view);
  refreshModelCatalog();
  return {
    root,
    update,
    showPage,
    refreshModelCatalog,
    dispose() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
  };
}

/** The bridge rejects with Electron's invocation wrapper around the real message; show only the message. */
export function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '').slice(0, 400);
}
