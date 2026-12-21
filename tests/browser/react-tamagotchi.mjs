/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import assert from "node:assert/strict";

import { basePath, evaluate, navigate, waitForReady } from "./harness.mjs";
import { clickSelector, waitForBrowserState } from "./page-actions.mjs";

export async function smokeReactTamagotchi(cdp, origin) {
  await navigate(cdp, `${origin}${basePath}react.html`);
  await waitForReady(cdp, "#react-status");
  await waitForBrowserState(cdp, reactStateScript("mounted"), {
    timeoutMessage: "React Tamagotchi did not mount",
  });

  await checkCooperativeReload(cdp);
  await clickSelector(cdp, "#react-pet-action-ignore");
  await waitForBrowserState(cdp, reactStateScript(`
    state.mood === "hungry" &&
    state.widgetMood === "hungry" &&
    state.deviceLabel === "Octopus Octi mood hungry"
  `), {
    timeoutMessage: "React Tamagotchi action did not update",
  });

  await clickSelector(cdp, "#react-pet-art-toggle");
  const state = await waitForBrowserState(cdp, reactStateScript(`
    state.mood === "hungry" &&
    state.widgetMood === "hungry" &&
    state.deviceLabel === "Virtual pet Mochi mood hungry" &&
    state.art === "pet" &&
    state.toggleChecked === false
  `), {
    timeoutMessage: "React Tamagotchi view toggle did not update",
  });

  assert.deepEqual(state, {
    status: "Ready",
    mood: "hungry",
    widgetMood: "hungry",
    deviceMood: "hungry",
    deviceLabel: "Virtual pet Mochi mood hungry",
    art: "pet",
    toggleChecked: false,
  });
}

// Ask the page to reload during the new widget's passive setup, while
// React is committing and a Lean call is still on the stack.
async function checkCooperativeReload(cdp) {
  await evaluate(cdp, `(() => {
    const start = window.setInterval, stop = window.clearInterval;
    const trace = window.virReload = { events: [], errors: [] };
    const failed = event => trace.errors.push(event.message);
    window.addEventListener("error", failed);
    let first, firstWidget;
    window.setInterval = function (run, delay, ...args) {
      const id = start.call(this, run, delay, ...args);
      if (delay === 1000) {
        trace.events.push("start");
        if (first === undefined) {
          first = id;
          firstWidget = document.querySelector("#react-pet-widget");
          const button = document.querySelector("#react-reload");
          if (button.disabled) trace.errors.push("reload still disabled at passive setup");
          button.click();
          if (button.disabled) trace.events.push("reload");
        } else if (document.querySelector("#react-pet-widget") === firstWidget) {
          trace.errors.push("the original widget was never replaced");
        }
      }
      return id;
    };
    window.clearInterval = function (id) {
      if (id === first) trace.events.push("stop");
      return stop.call(this, id);
    };
    trace.restore = () => {
      window.removeEventListener("error", failed);
      window.setInterval = start;
      window.clearInterval = stop;
      delete window.virReload;
    };
  })()`);
  try {
    await clickSelector(cdp, "#react-reload");
    const trace = await waitForBrowserState(cdp, `(() => {
      const { events, errors } = window.virReload;
      return { ready: errors.length > 0 || events.length >= 4, value: { events, errors } };
    })()`, { timeoutMessage: "React reload did not release the previous interval" });
    assert.deepEqual(trace, { events: ["start", "reload", "stop", "start"], errors: [] });
  } finally {
    await evaluate(cdp, "window.virReload.restore()");
  }
}

function reactStateScript(condition) {
  return `(() => {
    const widget = document.querySelector("#react-pet-widget");
    const device = document.querySelector("#react-pet-device");
    const toggle = document.querySelector("#react-pet-art-toggle");
    const mounted = widget instanceof HTMLElement
      && device instanceof HTMLElement
      && toggle instanceof HTMLInputElement;
    const state = {
      status: document.querySelector("#react-status")?.textContent?.trim(),
      mood: document.querySelector("#react-pet-mood")?.textContent,
      widgetMood: widget?.dataset.mood,
      deviceMood: device?.dataset.mood,
      deviceLabel: device?.getAttribute("aria-label"),
      art: device?.dataset.art,
      toggleChecked: toggle instanceof HTMLInputElement ? toggle.checked : undefined,
    };
    return {
      ready: Boolean(${condition}),
      value: state,
      mounted,
      ...state,
    };
  })()`;
}
