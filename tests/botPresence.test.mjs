import assert from "node:assert/strict";
import test from "node:test";
import {
  startRotatingPresence,
  stopRotatingPresence,
} from "../dist/utils/botPresence.js";

test("presence registra um unico timer e pode ser parada e reiniciada", () => {
  const updates = [];
  const client = {
    user: {
      setPresence(value) {
        updates.push(value);
      },
    },
  };

  try {
    assert.equal(startRotatingPresence(client), true);
    assert.equal(startRotatingPresence(client), false);
    assert.equal(updates.length, 1);
    assert.equal(stopRotatingPresence(), true);
    assert.equal(stopRotatingPresence(), false);
    assert.equal(startRotatingPresence(client), true);
    assert.equal(updates.length, 2);
  } finally {
    stopRotatingPresence();
  }
});
