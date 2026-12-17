import { useState } from "react";
import { readJson } from "../lib/api";

// Discord bot status shown on the dashboard and in the setup modal: whether a
// token is configured, its masked form, the app id and the invite URL. No
// effects: App's mount effect calls fetchDiscord.

export function useDiscordStatus() {
  const [discordConfigured, setDiscordConfigured] = useState(false);
  const [discordMaskedToken, setDiscordMaskedToken] = useState<string | null>(null);
  const [discordAppId, setDiscordAppId] = useState<string>("");
  const [discordInviteUrl, setDiscordInviteUrl] = useState<string | null>(null);

  const fetchDiscord = async () => {
    try {
      const data = await readJson("/api/discord");
      setDiscordConfigured(!!data.tokenConfigured);
      setDiscordMaskedToken(data.maskedToken || null);
      setDiscordAppId(data.appId || "");
      setDiscordInviteUrl(data.inviteUrl || null);
    } catch (err) {
      console.error("Failed to fetch discord status", err);
    }
  };

  return { discordConfigured, discordMaskedToken, discordAppId, discordInviteUrl, fetchDiscord };
}
