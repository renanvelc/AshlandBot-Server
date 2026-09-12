import { ActivityType, Client } from "discord.js";

const PRESENCE_ROTATION_INTERVAL_MS = 5 * 60 * 1000;

const PRESENCE_MESSAGES = [
  "🎭 Sua história começa na Ashland!",
  "🌐 discord.gg/ashland | Entre agora!",
  "🏙️ Viva sua história na Ashland!",
  "🔥 O melhor RP te espera!",
];

let presenceTimer: NodeJS.Timeout | undefined;

export function startRotatingPresence(client: Client): boolean {
  if (presenceTimer) return false;

  let currentIndex = 0;

  const updatePresence = () => {
    const message = PRESENCE_MESSAGES[currentIndex];

    try {
      client.user?.setPresence({
        activities: [{
          name: "Custom Status",
          state: message,
          type: ActivityType.Custom,
        }],
        status: "online",
      });

      console.log(`Presença definida: ${message}`);
      currentIndex = (currentIndex + 1) % PRESENCE_MESSAGES.length;
    } catch (error) {
      console.error("Não foi possível atualizar a presença do bot:", error);
    }
  };

  updatePresence();
  presenceTimer = setInterval(updatePresence, PRESENCE_ROTATION_INTERVAL_MS);
  presenceTimer.unref();
  return true;
}

export function stopRotatingPresence(): boolean {
  if (!presenceTimer) return false;
  clearInterval(presenceTimer);
  presenceTimer = undefined;
  return true;
}
