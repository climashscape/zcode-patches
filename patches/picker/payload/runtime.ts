interface PickerUsage {
  [key: string]: number;
}

interface PickerConfig {
  on: boolean;
  cards: boolean;
  boards: boolean;
  frequency: boolean;
  multi: boolean;
  cardWidth: number;
  railHeight: number;
  descriptionLines: number;
  boardHeight: number;
  headerWidth: number;
  statusWidth: number;
}

interface RuntimeLike {
  flags?: Record<string, boolean>;
  values?: Record<string, unknown>;
  subscribe?: (listener: () => void) => () => void;
}

interface PickerGlobal {
  usage: PickerUsage;
  config(): PickerConfig;
}

const DEFAULTS = {
  cardWidth: 300,
  railHeight: 200,
  descriptionLines: 6,
  boardHeight: 28,
  headerWidth: 96,
  statusWidth: 300,
};

const numberIn = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
};

export default (_host: unknown, data: { usage?: PickerUsage } = {}): void => {
  const scope = globalThis as { __zcodePicker?: PickerGlobal; __zcodePatches?: RuntimeLike };
  const runtime = scope.__zcodePatches;
  const usage = data.usage && typeof data.usage === 'object' ? data.usage : {};
  const config = (): PickerConfig => {
    const on = runtime?.flags?.picker !== false;
    const values = runtime?.values ?? {};
    return {
      on,
      cards: on && values['picker.horizontalCards'] !== false,
      boards: on && values['picker.boardBar'] !== false,
      frequency: on && values['picker.frequency'] !== false,
      multi: on && values['picker.multiSelect'] !== false,
      cardWidth: numberIn(values['picker.cardWidth'], DEFAULTS.cardWidth, 160, 480),
      railHeight: numberIn(values['picker.railHeight'], DEFAULTS.railHeight, 120, 400),
      descriptionLines: numberIn(values['picker.descriptionLines'], DEFAULTS.descriptionLines, 1, 12),
      boardHeight: numberIn(values['picker.boardBarHeight'], DEFAULTS.boardHeight, 20, 48),
      headerWidth: DEFAULTS.headerWidth,
      statusWidth: DEFAULTS.statusWidth,
    };
  };
  scope.__zcodePicker = { usage, config };
  const reflect = (): void => {
    const settings = config();
    const root = typeof document === 'undefined' ? undefined : document.documentElement;
    if (!root) return;
    root.style.setProperty('--zc-picker-rail-h', `${settings.railHeight}px`);
    root.style.setProperty('--zc-picker-card-h', `${Math.max(80, settings.railHeight - 16)}px`);
    root.style.setProperty('--zc-picker-board-h', `${settings.boardHeight}px`);
    root.style.setProperty('--zc-picker-desc-lines', String(settings.descriptionLines));
  };
  reflect();
  runtime?.subscribe?.(reflect);
};
