import { useState } from 'react';
import { Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useLocale } from './locale';

const palette = ['app', 'paper', 'amoled'] as const;
type Palette = typeof palette[number];
export type ReaderAppearance = { palette: Palette; scale: number; spacing: number };
const defaults: ReaderAppearance = { palette: 'app', scale: 100, spacing: 1.7 };
const storageKey = 'parsiword-reader-preferences-v1';

export function loadReaderAppearance(): ReaderAppearance {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && palette.includes(saved.palette) && Number.isFinite(saved.scale) && Number.isFinite(saved.spacing)) {
      return { palette: saved.palette, scale: Math.min(175, Math.max(85, saved.scale)), spacing: Math.min(2.3, Math.max(1.3, saved.spacing)) };
    }
  } catch { /* Keep the defaults when storage cannot be read. */ }
  return defaults;
}

export function ReaderAppearanceControl({ appearance, onChange }: { appearance: ReaderAppearance; onChange: (value: ReaderAppearance) => void }) {
  const { locale, dir, number } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const label = fa ? 'ظاهر مطالعه' : 'Reading appearance';
  const set = (next: ReaderAppearance) => {
    onChange(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Apply to this session anyway. */ }
  };
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><Type aria-hidden="true" />{label}</Button></DialogTrigger>
    <DialogContent aria-describedby={undefined} dir={dir}>
      <DialogTitle>{label}</DialogTitle>
      <ToggleGroup variant="outline" type="single" value={appearance.palette} aria-label={fa ? 'پس‌زمینهٔ مطالعه' : 'Reading surface'}
        onValueChange={value => { if (palette.includes(value as Palette)) set({ ...appearance, palette: value as Palette }); }}>
        <ToggleGroupItem value="app">{fa ? 'تم برنامه' : 'App theme'}</ToggleGroupItem>
        <ToggleGroupItem value="paper">{fa ? 'کاغذی' : 'Sepia'}</ToggleGroupItem>
        <ToggleGroupItem value="amoled">{fa ? 'مشکی' : 'AMOLED'}</ToggleGroupItem>
      </ToggleGroup>
      <label className="grid gap-1">{fa ? 'اندازهٔ متن' : 'Text size'} <input type="range" min={85} max={175} step={5} value={appearance.scale}
        onChange={event => set({ ...appearance, scale: event.target.valueAsNumber })} /><output>{number(appearance.scale)}%</output></label>
      <label className="grid gap-1">{fa ? 'فاصلهٔ سطرها' : 'Line spacing'} <input type="range" min={1.3} max={2.3} step={.1} value={appearance.spacing}
        onChange={event => set({ ...appearance, spacing: event.target.valueAsNumber })} /><output>{number(appearance.spacing)}</output></label>
      <div dir="auto" className="reader-appearance-sample rounded-md border p-3" data-reading-palette={appearance.palette}
        style={{ fontSize: `${appearance.scale}%`, lineHeight: appearance.spacing }}>
        {fa ? 'متن فارسی در کنار Markdown، کد و ریاضی.' : 'Read Markdown with comfortable text and spacing.'}
      </div>
      <Button variant="ghost" size="sm" onClick={() => set(defaults)}>{fa ? 'بازنشانی' : 'Reset'}</Button>
    </DialogContent>
  </Dialog>;
}
