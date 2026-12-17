import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { type Tier, tiers } from "@/domain/enums";
import type { AccountProfileId } from "@/domain/game-account/types";

function nearestTier(target: Tier, visible: Tier[]) {
  if (visible.includes(target)) return target;
  // Continue down the priorities, then back up before falling back to Pool.
  const ranked = visible.filter((tier) => tier !== "Pool");
  return (
    ranked.find((tier) => tiers.indexOf(tier) > tiers.indexOf(target)) ??
    ranked.at(-1) ??
    visible[0]
  );
}

export function useRecommendationTierNavigation(
  profileId: AccountProfileId | undefined,
  visible: Tier[],
  ready: boolean,
  dialogOpen: boolean
) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<Tier | null>(null);
  const anchor = useRef<Tier | null>(null);
  const applying = useRef<Tier | null>(null);
  const lastLayout = useRef<Tier[] | null>(null);
  const previousProfile = useRef(profileId);

  const remember = useCallback((tier: Tier | null) => {
    anchor.current = tier;
    setCurrent(tier);
  }, []);
  const jump = useCallback(
    (tier: Tier) => {
      const section = bodyRef.current?.querySelector<HTMLElement>(
        `#recommendations-${tier}`
      );
      if (!section) return;
      remember(tier);
      section.scrollIntoView({ block: "start", behavior: "instant" });
    },
    [remember]
  );
  const rememberApplyTier = useCallback((tier: Tier) => {
    applying.current = tier;
  }, []);

  useLayoutEffect(() => {
    if (previousProfile.current !== profileId) {
      previousProfile.current = profileId;
      applying.current = null;
      remember(null);
    }
    // Partial runs temporarily remove sections and clamp the scroll position.
    // Never let those scroll events replace a player's chosen tier.
    if (!ready) {
      lastLayout.current = null;
      return;
    }
    if (dialogOpen) return;
    const body = bodyRef.current;
    if (!body) return;
    const target = applying.current ?? anchor.current;
    applying.current = null;
    if (target && lastLayout.current !== visible) {
      const tier = nearestTier(target, visible);
      if (tier) jump(tier);
      else remember(null);
    }
    lastLayout.current = visible;

    const trackScroll = () => {
      const top = body.getBoundingClientRect().top + 1;
      // A short final section can be fully visible without reaching the top.
      if (
        anchor.current &&
        body.scrollTop > 0 &&
        body.scrollTop + body.clientHeight >= body.scrollHeight - 1
      ) {
        const selected = body.querySelector(
          `#recommendations-${anchor.current}`
        );
        if (selected && selected.getBoundingClientRect().top >= top - 2) return;
      }
      for (const tier of visible) {
        const rect = body
          .querySelector(`#recommendations-${tier}`)
          ?.getBoundingClientRect();
        if (rect && rect.top <= top && rect.bottom > top) {
          remember(tier);
          return;
        }
      }
      if (body.scrollTop === 0) remember(null);
    };
    body.addEventListener("scroll", trackScroll);
    return () => body.removeEventListener("scroll", trackScroll);
  }, [profileId, ready, dialogOpen, visible, jump, remember]);

  return { bodyRef, current, jump, rememberApplyTier };
}
