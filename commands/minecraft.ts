import { isIP } from 'node:net';
import { setInterval } from 'node:timers';
import { ApplicationCommandOptionType, ApplicationIntegrationType, EmbedBuilder, escapeMarkdown, InteractionContextType, MessageFlags } from 'discord.js';
import type { CommandConfig, CommandModule } from '../types.ts';

type Edition = 'java' | 'bedrock';

type ServerStatus = {
    verdict: 'online' | 'offline' | 'unknown'
    validUntil: string
    port?: number
    latency?: number | null
    version?: { name: string } | null
    motd?: { clean: string } | null
    favicon?: string | null
    players?: {
        online: number
        max: number
        sample?: { name: string }[]
    } | null
    gamemode?: string | null
};

type RecentServer = { address: string, edition: Edition, expiresAt: number };

type PlayerListResponse = {
    online: boolean
    debug?: { query?: boolean }
    players?: { online: number, list?: { name: string }[] }
};

const MAX_RECENT_SERVERS = 25;
const HISTORY_TTL = 7 * 24 * 60 * 60 * 1000;
const recentServers = new Map<string, RecentServer[]>();
const editions = { java: 'Java', bedrock: 'Bedrock' } as const;

export const config = {
    name: 'minecraft',
    description: 'Checks the status of a Minecraft server.',
    enabled: true,
    options: [
        {
            name: 'server',
            description: 'Server hostname or IP address, with an optional port.',
            type: ApplicationCommandOptionType.String,
            required: true,
            autocomplete: true,
            max_length: 260
        },
        {
            name: 'edition',
            description: 'Select Bedrock before typing the server to see your Bedrock history. Defaults to Java.',
            type: ApplicationCommandOptionType.String,
            choices: Object.entries(editions).map(([value, name]) => ({ name, value }))
        }
    ],
    contexts: [
        InteractionContextType.Guild,
        InteractionContextType.BotDM,
        InteractionContextType.PrivateChannel
    ],
    integration_types: [
        ApplicationIntegrationType.GuildInstall,
        ApplicationIntegrationType.UserInstall
    ]
} satisfies CommandConfig;

function getRecentServers(userId: string, now: number): RecentServer[] {
    const history = recentServers.get(userId)?.filter(server => server.expiresAt > now) ?? [];
    if (history.length === 0) recentServers.delete(userId);
    else recentServers.set(userId, history);
    return history;
}

setInterval(() => {
    const now = Date.now();
    for (const userId of recentServers.keys()) getRecentServers(userId, now);
}, 60 * 60 * 1000).unref();

function parseAddress(input: string): string | undefined {
    const address = input.trim().toLowerCase();
    if (isIP(address) === 6 && !address.includes('%')) {
        return `[${address}]`;
    }

    const parts = /^(?:\[([\da-f:.]+)\]|([a-z\d.-]+))(?::(\d{1,5}))?$/u.exec(address);
    if (!parts) return;

    const [, ipv6, hostname, portText] = parts;
    const host = ipv6 ?? hostname!;
    const port = portText === undefined ? undefined : Number(portText);
    const validHostname = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.?$/u;
    if (ipv6 ? isIP(host) !== 6 : host.length > 253 || !validHostname.test(host)) return;
    if (port !== undefined && (port < 1 || port > 65_535)) return;

    const displayHost = ipv6 ? `[${host}]` : host;
    return port === undefined ? displayHost : `${displayHost}:${port}`;
}

function displayText(text: string, maxLength: number): string {
    const cleaned = text.replaceAll(/§(?:#[\da-f]{6}|[\da-fk-orx])/giu, '').trim();
    const escaped = escapeMarkdown(cleaned);
    return escaped.length > maxLength ? `${escaped.slice(0, maxLength - 1)}…` : escaped;
}

function playerNames(players: { name: string }[] = []): string[] {
    return players.map(player => player.name.replaceAll(/\s+/gu, ' ').trim()).filter(Boolean);
}

function formatPlayerList(names: string[]): string {
    const escapedNames = names.map(name => escapeMarkdown(name));
    const list = escapedNames.join(', ');
    if (list.length <= 1024) return list;

    let displayed = '';
    let remaining = names.length;
    for (const name of escapedNames) {
        const next = displayed ? `${displayed}, ${name}` : name;
        if (`${next}\n+ ${remaining - 1} more`.length > 1024) break;
        displayed = next;
        remaining--;
    }

    return `${displayed}\n+ ${remaining} more`.trimStart();
}

async function queryPlayerList(address: string) {
    const response = await fetch(`https://api.mcsrvstat.us/3/${encodeURIComponent(address)}`, {
        headers: { 'User-Agent': 'Quinton/1.0 (+https://github.com/wkangg/quinton)' },
        signal: AbortSignal.timeout(6_000)
    });
    if (!response.ok) return;

    const status = await response.json() as PlayerListResponse;
    if (!status.online || !status.players) return;

    const names = playerNames(status.players.list);
    const online = status.players.online;
    const hasFullList = status.debug?.query === true && names.length === online;
    return { names, online, hasFullList };
}

export const autocomplete: NonNullable<CommandModule['autocomplete']> = async (_client, interaction) => {
    const edition = interaction.options.getString('edition') === 'bedrock' ? 'bedrock' : 'java';
    const query = interaction.options.getFocused().trim().toLowerCase();
    const choices = getRecentServers(interaction.user.id, Date.now())
        .filter(server => server.edition === edition && server.address.length <= 100 && server.address.includes(query))
        .map(({ address }) => ({ name: address, value: address }));
    return interaction.respond(choices);
};

export const execute: CommandModule['execute'] = async (client, interaction) => {
    const address = parseAddress(interaction.options.getString('server', true));
    if (!address) {
        return interaction.reply({
            content: 'Enter a hostname or IP address, with an optional port (e.g. `play.example.com:25565`).',
            flags: MessageFlags.Ephemeral
        });
    }

    const edition = interaction.options.getString('edition') === 'bedrock' ? 'bedrock' : 'java';
    const userId = interaction.user.id;
    const now = Date.now();
    const history = getRecentServers(userId, now)
        .filter(entry => entry.address !== address || entry.edition !== edition);
    history.unshift({ address, edition, expiresAt: now + HISTORY_TTL });
    recentServers.set(userId, history.slice(0, MAX_RECENT_SERVERS));

    await interaction.deferReply();

    let status: ServerStatus;
    try {
        const response = await fetch(`https://minecraftstatus.com/api/status/${edition}/${encodeURIComponent(address)}`, {
            signal: AbortSignal.timeout(12_000)
        });
        if (response.status === 429) return interaction.editReply('Minecraft lookups are temporarily rate limited. Try again shortly.');
        if (response.status === 400 || response.status === 403) {
            return interaction.editReply('The status service could not check that address. Use a public Minecraft server address.');
        }
        if (!response.ok) throw new Error(`MinecraftStatus.com returned HTTP ${response.status}`);
        status = await response.json() as ServerStatus;
        if (!status || !['online', 'offline', 'unknown'].includes(status.verdict)) {
            throw new TypeError('MinecraftStatus.com returned an invalid status response');
        }
    } catch (error) {
        client.logger.warn(error);
        return interaction.editReply('The Minecraft status service is unavailable right now. Try again shortly.');
    }

    const verdict = Date.parse(status.validUntil) > Date.now() ? status.verdict : 'unknown';
    const labels = { online: 'Online', offline: 'Offline', unknown: 'Unreachable or status unknown' };
    const colors = { online: 0x57_F2_87, offline: 0xED_42_45, unknown: 0xFE_E7_5C };
    const embed = new EmbedBuilder()
        .setTitle(address.length > 256 ? `${address.slice(0, 255)}…` : address)
        .setColor(colors[verdict])
        .setFooter({ text: 'Status by MinecraftStatus.com' })
        .addFields(
            { name: 'Status', value: labels[verdict], inline: true },
            { name: 'Edition', value: editions[edition], inline: true }
        );

    if (verdict === 'online') {
        const motd = displayText(status.motd?.clean ?? '', 1024);
        if (motd) embed.setDescription(motd);
        if (status.port) embed.addFields({ name: 'Port', value: String(status.port), inline: true });
        if (status.version?.name) embed.addFields({ name: 'Version', value: displayText(status.version.name, 256) || 'Unknown', inline: true });
        if (status.gamemode) embed.addFields({ name: 'Game mode', value: displayText(status.gamemode, 256) || 'Unknown', inline: true });
        embed.addFields({
            name: 'Ping (from status service)',
            value: status.latency == null ? 'Unavailable' : `${status.latency} ms`,
            inline: true
        });

        if (status.players) {
            embed.addFields({ name: 'Players', value: `${status.players.online} / ${status.players.max}`, inline: true });

            let names = playerNames(status.players.sample);
            let listLabel = 'Players';
            if (edition === 'java' && names.length < status.players.online) {
                const list = await queryPlayerList(address).catch(() => {});
                if (list && list.names.length > 0 && (list.hasFullList || list.names.length > names.length)) {
                    names = list.names;
                    if (list.hasFullList) listLabel = 'Player list';
                    if (list.online !== status.players.online) listLabel += ` (${list.online} online when checked)`;
                    embed.setFooter({ text: 'Status by MinecraftStatus.com · Player names by mcsrvstat.us' });
                }
            }

            if (names.length > 0) {
                embed.addFields({ name: listLabel, value: formatPlayerList(names) });
            } else if (status.players.online > 0) {
                embed.addFields({ name: 'Player list', value: 'No player names available.' });
            }
        }
    }

    const reply = { embeds: [embed], allowedMentions: { parse: [] } } as const;
    const favicon = verdict === 'online' && status.favicon;
    const pngDataPrefix = 'data:image/png;base64,';
    if (typeof favicon === 'string' && favicon.startsWith(pngDataPrefix)) {
        const attachment = Buffer.from(favicon.slice(pngDataPrefix.length), 'base64');
        if (attachment.length > 0) {
            const name = 'server-icon.png';
            embed.setThumbnail(`attachment://${name}`);
            return interaction.editReply({ ...reply, files: [{ attachment, name }] });
        }
    }

    return interaction.editReply(reply);
};