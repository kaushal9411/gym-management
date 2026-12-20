'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { ReceiptOpenContext, ReceiptShell, splitReceiptClasses } from '@/components/ui/receipt-shell';
import { cn } from '@/lib/utils';

/** Radix root that also tells the receipt when it is closing (see `ReceiptOpenContext`). */
function Drawer(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return (
    <ReceiptOpenContext.Provider value={props.open !== false}>
      <DialogPrimitive.Root {...props} />
    </ReceiptOpenContext.Provider>
  );
}
const DrawerTrigger = DialogPrimitive.Trigger;
const DrawerPortal = DialogPrimitive.Portal;
const DrawerClose = DialogPrimitive.Close;

const DrawerOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'receipt-overlay fixed inset-0 z-50 bg-black/55 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0',
      className,
    )}
    {...props}
  />
));
DrawerOverlay.displayName = DialogPrimitive.Overlay.displayName;

const receiptSideClasses = {
  right: 'inset-y-0 right-0 h-full w-full max-w-sm',
  bottom: 'inset-x-0 bottom-0 max-h-[88dvh] w-full',
} as const;

type DrawerSide = 'left' | keyof typeof receiptSideClasses;

const closeButton = (
  <DialogPrimitive.Close className="absolute right-4 top-4 rounded-md p-1 text-muted-foreground opacity-70 transition-all hover:opacity-100 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <X className="size-4" />
    <span className="sr-only">Close</span>
  </DialogPrimitive.Close>
);

/** Right panels and bottom sheets are receipts like every popup. The left side is the phone navigation menu, not a popup, so it stays a plain panel. */
const DrawerContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { side?: DrawerSide }
>(({ className, children, side = 'right', ...props }, ref) => {
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const { frame, paper } = splitReceiptClasses(className);
  return (
    <DrawerPortal>
      <DrawerOverlay ref={overlayRef} />
      {side === 'left' ? (
        <DialogPrimitive.Content
          ref={ref}
          className={cn(
            'fixed inset-y-0 left-0 z-50 flex h-full w-full max-w-sm flex-col gap-4 border-r bg-card p-6 shadow-xl',
            'data-[state=open]:animate-in data-[state=open]:slide-in-from-left data-[state=open]:duration-300 data-[state=open]:ease-out',
            'data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=closed]:duration-200',
            className,
          )}
          {...props}
        >
          {children}
          {closeButton}
        </DialogPrimitive.Content>
      ) : (
        <DialogPrimitive.Content ref={ref} data-side={side} className={cn('receipt fixed z-50 outline-none', receiptSideClasses[side], frame)} {...props}>
          <ReceiptShell overlayRef={overlayRef} paperClassName={cn('flex flex-1 flex-col gap-4 p-6', paper)}>
            {children}
            {closeButton}
          </ReceiptShell>
        </DialogPrimitive.Content>
      )}
    </DrawerPortal>
  );
});
DrawerContent.displayName = DialogPrimitive.Content.displayName;

function DrawerHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('receipt-header flex flex-col space-y-1.5', className)} {...props} />;
}

function DrawerFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-auto flex flex-col gap-2', className)} {...props} />;
}

const DrawerTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn('text-lg font-semibold leading-none tracking-tight', className)} {...props} />
));
DrawerTitle.displayName = DialogPrimitive.Title.displayName;

const DrawerDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />
));
DrawerDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Drawer,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
