// The pixel wizard (brand/mascot.tsx) perched on the Onboarding card and Settings › About card rim: rests calmly, sits
// up with a spark of magic when the pointer approaches, naps when idle, and hops + says hello when poked. In the
// place and manner of the Shiba pup that came before. Respects prefers-reduced-motion.
import { useCallback, useEffect, useRef, useState } from "react";
import { MascotSprite } from "../brand/mascot.tsx";
import { t } from "../i18n.ts";

type Mood = "sit" | "alert" | "sleep";

const NEAR_DISTANCE = 150;
const SLEEP_AFTER_MS = 18_000;

export function OnboardingMascot({ className, excited = false, starHref }: { className?: string; excited?: boolean; starHref?: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [mood, setMood] = useState<Mood>("sit");
  const [flip, setFlip] = useState(false);
  const [blink, setBlink] = useState(false);
  const [glow, setGlow] = useState(false);
  const [hopId, setHopId] = useState<number>();
  const [helloId, setHelloId] = useState<number>();

  const moodRef = useRef<Mood>("sit");
  moodRef.current = mood;
  const sleepTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const helloTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const petSeq = useRef(0);

  const scheduleSleep = useCallback(() => {
    clearTimeout(sleepTimer.current);
    sleepTimer.current = setTimeout(() => setMood("sleep"), SLEEP_AFTER_MS);
  }, []);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    scheduleSleep();
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const { clientX: x, clientY: y } = event;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const rect = rootRef.current?.getBoundingClientRect();
        if (!rect) return;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const near = Math.hypot(x - cx, y - cy) < NEAR_DISTANCE;
        if (moodRef.current === "sleep" && !near) return;
        if (near) {
          setMood("alert");
          scheduleSleep();
        } else if (moodRef.current === "alert") {
          setMood("sit");
          scheduleSleep();
        }
        if (Math.abs(x - cx) > 6) setFlip(x < cx);
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      clearTimeout(sleepTimer.current);
      clearTimeout(helloTimer.current);
      cancelAnimationFrame(frame);
    };
  }, [scheduleSleep]);

  const effectiveMood: Mood = excited ? "alert" : mood;

  useEffect(() => {
    if (effectiveMood === "sleep" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = () => {
      timer = setTimeout(() => {
        setBlink(true);
        timer = setTimeout(() => {
          setBlink(false);
          loop();
        }, 140);
      }, 2600 + Math.random() * 3400);
    };
    loop();
    return () => clearTimeout(timer);
  }, [effectiveMood]);

  useEffect(() => {
    if (effectiveMood !== "alert" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setGlow(false);
      return;
    }
    const interval = setInterval(() => setGlow((value) => !value), excited ? 220 : 420);
    return () => clearInterval(interval);
  }, [effectiveMood, excited]);

  const pet = () => {
    const seq = ++petSeq.current;
    setMood("alert");
    setHopId(seq);
    setHelloId(seq);
    scheduleSleep();
    clearTimeout(helloTimer.current);
    helloTimer.current = setTimeout(() => {
      if (petSeq.current === seq) setHelloId(undefined);
    }, starHref ? 2800 : 1100);
  };

  return (
    <div ref={rootRef} className={`onboarding-mascot${className ? ` ${className}` : ""}`}>
      <button type="button" className="onboarding-mascot-trigger" aria-label={t("onboarding.pokeMascot")} onClick={pet}>
        <span className="onboarding-mascot-shadow" aria-hidden="true" />
        <span key={hopId ? `hop-${hopId}` : "hop"} className={`onboarding-mascot-hop${hopId ? " is-hopping" : ""}`}>
          <span className={`onboarding-mascot-sprite${flip && !excited ? " is-flipped" : ""}`} aria-hidden="true">
            <MascotSprite pose={effectiveMood === "alert" ? "alert" : "sit"} eyes={blink || effectiveMood === "sleep" ? "closed" : "open"} glow={glow} />
          </span>
        </span>
        {effectiveMood === "sleep" ? (
          <span className="onboarding-mascot-sleep" aria-hidden="true">
            z
          </span>
        ) : null}
      </button>
      {helloId ? (
        starHref ? (
          <a key={`hello-${helloId}`} className="onboarding-mascot-bubble is-link" href={starHref} target="_blank" rel="noreferrer">
            {t("settings.about.mascotStar")}
          </a>
        ) : (
          <span key={`hello-${helloId}`} className="onboarding-mascot-bubble" aria-hidden="true">
            {t("onboarding.mascotHello")}
          </span>
        )
      ) : null}
    </div>
  );
}
