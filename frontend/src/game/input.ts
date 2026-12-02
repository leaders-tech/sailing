/*
Keyboard and mouse input for the game: which keys are held, single key presses, and mouse
drag/wheel for the camera.
Edit this file to change how raw input is collected. Key bindings live in Game.ts.
*/

export class Input {
  private held = new Set<string>();
  private pressed = new Set<string>();
  dragX = 0;
  dragY = 0;
  wheel = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private element: HTMLElement;
  private listeners: [EventTarget, string, EventListener][] = [];

  constructor(element: HTMLElement) {
    this.element = element;
    const on = <K extends keyof WindowEventMap>(target: EventTarget, type: K | string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.listeners.push([target, type, fn as EventListener]);
    };
    on(window, "keydown", (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Tab"].includes(e.code)) e.preventDefault();
      if (!this.held.has(e.code)) this.pressed.add(e.code);
      this.held.add(e.code);
    });
    on(window, "keyup", (e: KeyboardEvent) => this.held.delete(e.code));
    on(window, "blur", () => this.held.clear());
    on(element, "pointerdown", (e: PointerEvent) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      element.setPointerCapture(e.pointerId);
    });
    on(element, "pointermove", (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragX += e.clientX - this.lastX;
      this.dragY += e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    const stop = (e: PointerEvent) => {
      this.dragging = false;
      if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId);
    };
    on(element, "pointerup", stop);
    on(element, "pointercancel", stop);
    on(
      element,
      "wheel",
      (e: WheelEvent) => {
        e.preventDefault();
        this.wheel += e.deltaY;
      },
      { passive: false },
    );
    on(element, "contextmenu", (e: Event) => e.preventDefault());
  }

  isDown(...codes: string[]): boolean {
    return codes.some((c) => this.held.has(c));
  }

  /** True once per key press. */
  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** Call at the end of every frame. */
  endFrame() {
    this.pressed.clear();
    this.dragX = 0;
    this.dragY = 0;
    this.wheel = 0;
  }

  dispose() {
    for (const [t, type, fn] of this.listeners) t.removeEventListener(type, fn);
    this.listeners = [];
    void this.element;
  }
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}
