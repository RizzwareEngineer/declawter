import { name } from "./parts.ts";

const drawing = 520;
const flying = 760;
const between = 90;

const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export const crossOff = (frame: HTMLElement, ids: string[]) => {
  const inks = ids.flatMap(
    (id) => frame.querySelector(`[data-row="${CSS.escape(id)}"] .${name("ink")}`) ?? [],
  );
  return () => {
    if (isStill()) return;
    const marks = [...frame.querySelectorAll<HTMLElement>(`.${name("fresh")}`)].slice(-inks.length);
    const page = frame.getBoundingClientRect();
    inks.forEach((ink, index) => {
      const mark = marks[index];
      if (!mark || !ink.isConnected) return;
      const from = ink.getBoundingClientRect();
      const to = mark.getBoundingClientRect();
      const line = document.createElement("div");
      line.className = name("flight");
      line.style.width = `${from.width}px`;
      const start = `translate(${from.left - page.left}px, ${from.top + from.height / 2 - page.top}px)`;
      const end = `translate(${to.left + to.width / 2 - page.left}px, ${to.top - page.top}px) rotate(90deg) scaleX(${to.height / from.width})`;
      const delay = drawing + index * between;
      frame.append(line);
      line.animate(
        [
          { transform: start, opacity: 1 },
          { transform: end, opacity: 1 },
        ],
        { duration: flying, delay, easing: "cubic-bezier(.6,0,.2,1)" },
      ).onfinish = () => line.remove();
      mark.animate([{ opacity: 0 }, { opacity: 0 }], { duration: delay + flying });
    });
  };
};
