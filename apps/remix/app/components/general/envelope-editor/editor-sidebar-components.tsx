import type { LayerDirection } from '@documenso/lib/client-only/hooks/use-editor-history';
import { cn } from '@documenso/ui/lib/utils';
import { Button } from '@documenso/ui/primitives/button';
import { Label } from '@documenso/ui/primitives/label';
import { Separator } from '@documenso/ui/primitives/separator';
import { Switch } from '@documenso/ui/primitives/switch';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Trans } from '@lingui/react/macro';
import { ArrowDownIcon, ArrowUpIcon, BringToFrontIcon, type LucideIcon, SendToBackIcon } from 'lucide-react';

type SidebarRowProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  destructive?: boolean;
};

export function SidebarRow({ icon: Icon, destructive, className, children, ...props }: SidebarRowProps) {
  return (
    <button
      type="button"
      className={cn(
        'flex h-[38px] w-full items-center gap-3 rounded-md px-2 text-left text-sm',
        'hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        'disabled:cursor-not-allowed disabled:opacity-60',
        destructive && 'text-destructive',
        className,
      )}
      {...props}
    >
      <Icon
        className={cn('h-[18px] w-5 shrink-0', destructive ? 'text-destructive' : 'text-muted-foreground')}
        aria-hidden
      />
      {children}
    </button>
  );
}

export function SidebarSectionLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn('mt-4 mb-1 px-2 font-medium text-muted-foreground text-xs', className)}>{children}</p>;
}

type ToggleRowProps = {
  id: string;
  icon: LucideIcon;
  label: React.ReactNode;
  description?: React.ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  className?: string;
};

export function SidebarToggleRow({
  id,
  icon: Icon,
  label,
  description,
  checked,
  onCheckedChange,
  className,
}: ToggleRowProps) {
  return (
    <div className={cn('px-2 py-1.5', className)}>
      <div className="flex items-center gap-3">
        <Icon className="h-[18px] w-5 shrink-0 text-muted-foreground" aria-hidden />
        <Label htmlFor={id} className="flex-1 cursor-pointer font-normal text-sm">
          {label}
        </Label>
        <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
      </div>
      {description && <p className="mt-0.5 ml-8 text-muted-foreground text-xs">{description}</p>}
    </div>
  );
}

export type SaveState =
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'dirty' }
  | { kind: 'idle' }
  | { kind: 'error' };

export function saveStatusText(autoSave: boolean, s: SaveState, now = new Date()): string {
  if (s.kind === 'saving') {
    return 'Saving...';
  }
  if (s.kind === 'error') {
    return "Couldn't save";
  }
  if (s.kind === 'saved') {
    const mins = Math.floor((now.getTime() - s.at.getTime()) / 60000);
    return mins < 1 ? 'Saved just now' : `Saved ${mins} min ago`;
  }
  if (!autoSave) {
    return s.kind === 'dirty' ? 'Unsaved changes' : 'Auto-save is off';
  }
  return 'Saved just now';
}

type EditorArrangeSectionProps = {
  layerNumber: number;
  totalLayers: number;
  onMove: (direction: LayerDirection) => void;
};

export function EditorArrangeSection({ layerNumber, totalLayers, onMove }: EditorArrangeSectionProps) {
  const { _ } = useLingui();

  const isAtTop = layerNumber >= totalLayers;
  const isAtBottom = layerNumber <= 1;

  return (
    <section>
      <Separator className="my-4" />

      <div className="px-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold text-sm">
            <Trans>Arrange</Trans>
          </h3>

          <span className="text-muted-foreground text-xs" aria-live="polite">
            <Trans>
              Layer {layerNumber} of {totalLayers}
            </Trans>
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full gap-1.5"
            disabled={isAtTop}
            title={_(msg`Bring to front`)}
            onClick={() => onMove('front')}
          >
            <BringToFrontIcon className="h-3.5 w-3.5" />
            <Trans>To front</Trans>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full gap-1.5"
            disabled={isAtBottom}
            title={_(msg`Send to back`)}
            onClick={() => onMove('back')}
          >
            <SendToBackIcon className="h-3.5 w-3.5" />
            <Trans>To back</Trans>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full gap-1.5"
            disabled={isAtTop}
            title={_(msg`Bring forward`)}
            onClick={() => onMove('forward')}
          >
            <ArrowUpIcon className="h-3.5 w-3.5" />
            <Trans>Forward</Trans>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full gap-1.5"
            disabled={isAtBottom}
            title={_(msg`Send backward`)}
            onClick={() => onMove('backward')}
          >
            <ArrowDownIcon className="h-3.5 w-3.5" />
            <Trans>Backward</Trans>
          </Button>
        </div>

        <p className="mt-2 text-muted-foreground text-xs">
          <Trans>Shortcuts: ⌥] forward, ⌥[ backward. Add ⇧ for front or back.</Trans>
        </p>
      </div>
    </section>
  );
}
