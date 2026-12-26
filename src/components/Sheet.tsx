'use client';

import { useLayoutEffect, useRef } from 'react';
import { useCloseOnBack } from './useCloseOnBack.ts';

/**
 * The second press of a double click or double tap on a card was aimed at the
 * card, but it lands on the sheet the first one opened: on the dimmed area,
 * which would close it again, or on a choice, which would change the task.
 * Presses this soon after opening are ignored.
 */
const OPEN_GUARD_MS = 400;

/**
 * A sheet that slides up from the bottom — the natural reach on a phone — for
 * one task: its category, its reminder, the task itself.
 *
 * It is a real modal `<dialog>`: while it is open, Tab and screen readers stay
 * inside it, and the board behind cannot be reached.
 */
export default function Sheet({
  label,
  heading,
  taskTitle,
  returnFocusTo,
  onClose,
  children,
}: {
  /** The dialog's accessible name. */
  label: string;
  heading: string;
  /** The task the sheet is about, shown under the heading; left out where the sheet holds the title itself. */
  taskTitle?: string;
  /**
   * A selector for the control to focus when the sheet closes and the one that
   * opened it is gone — the task's card may have been re-drawn elsewhere.
   */
  returnFocusTo: string;
  /** Asked to close, by any way there is. Returns false to stay open. */
  onClose: () => void | boolean;
  children: React.ReactNode;
}) {
  const sheetRef = useRef<HTMLDialogElement>(null);
  /** Did this press start on the dimmed area? Dragging a selection out of a field ends there too. */
  const pressedOutside = useRef(false);
  const openedAt = useRef(0);
  /** Did this press come too soon to have been aimed at the sheet? */
  const early = useRef(false);

  // Android's back gesture closes the sheet, not the app.
  useCloseOnBack(true, onClose);

  // Runs once, when the sheet opens — not again on later renders. The board
  // re-renders all the time (the minute tick, a finished save, each step of a
  // sort), and focusing the sheet then would pull focus out of a field inside
  // it and close the phone's keyboard.
  const fallback = useRef(returnFocusTo);
  useLayoutEffect(() => {
    const sheet = sheetRef.current!;
    const opener = document.activeElement;
    // Where to go if the task leaves the list on screen: the card next to it.
    const cards = [...document.querySelectorAll('.card')];
    const at = cards.findIndex((card) => card.contains(opener));
    const neighbours = at < 0 ? [] : [cards[at + 1], cards[at - 1]];
    sheet.showModal();
    sheet.focus();
    openedAt.current = performance.now();
    return () => {
      if (sheet.open) sheet.close();
      // Focus goes back to the control that opened the sheet. If the change
      // re-drew its card in another group, or answered its reminder, that control
      // is gone or can't be used any more: go to the new one.
      setTimeout(() => {
        const active = document.activeElement;
        const usable = (el: Element | null) => el instanceof HTMLElement && el.isConnected && !el.matches(':disabled');
        if (active !== document.body && usable(active)) return;
        const target = [
          opener,
          document.querySelector(fallback.current),
          ...neighbours.map((card) => card?.querySelector('.card-open') ?? null),
          document.querySelector('.tab[aria-selected="true"]'),
        ].find(usable);
        (target as HTMLElement | undefined)?.focus();
      });
    };
  }, []);

  /** On the dimmed area: it belongs to the dialog, but lies outside its box. */
  function outside(event: React.MouseEvent<HTMLDialogElement>): boolean {
    if (event.target !== event.currentTarget) return false;
    const box = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    );
  }

  function dropEarly(event: React.MouseEvent) {
    if (!early.current || !event.detail) return; // no detail: a key, not a press
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <dialog
      className="sheet"
      aria-label={label}
      tabIndex={-1}
      ref={sheetRef}
      onPointerDownCapture={(event) => {
        // When the finger came down, not when a busy phone got round to it.
        early.current = event.nativeEvent.timeStamp - openedAt.current < OPEN_GUARD_MS;
      }}
      onMouseDownCapture={dropEarly}
      onClickCapture={dropEarly}
      onPointerDown={(event) => {
        pressedOutside.current = outside(event);
      }}
      onClick={(event) => {
        if (pressedOutside.current && outside(event)) onClose();
      }}
      // Escape, or the back gesture where the browser hands it to the dialog.
      // The board decides when the sheet goes, so the browser's own close waits.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A browser may close a dialog that has refused once without asking it
      // again. Ask here instead, and stay on screen if the answer is to stay.
      onClose={(event) => {
        const sheet = event.currentTarget;
        if (!sheet.isConnected || sheet.open) return; // closed by the board itself
        if (onClose() === false) sheet.showModal();
      }}
    >
      <div className="panel-head">
        <h2>{heading}</h2>
        <button type="button" className="icon-button" onClick={() => onClose()}>
          cancel
        </button>
      </div>
      {taskTitle !== undefined && (
        <p className="sheet-task" dir="auto">
          {taskTitle}
        </p>
      )}
      {children}
    </dialog>
  );
}
