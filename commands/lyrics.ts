import { EmbedBuilder, ApplicationCommandOptionType, InteractionContextType, ApplicationIntegrationType } from 'discord.js';
import type { CommandConfig, CommandModule } from '../types.ts';
import { splitMessage, wait } from '../util/Util.ts';

type Syllable = { Text: string, IsPartOfWord?: boolean };
type Vocal = { Type: string, Text?: string, Lead?: { Text?: string, Syllables?: Syllable[] } };
type SpicyLyrics = { Type: 'Syllable' | 'Line' | 'Static', Content?: Vocal[], Lines?: { Text: string }[] };
type GeniusSong = { full_title: string, media?: { provider: string, url: string }[] };

// Matches a Spotify track link, URI or bare ID
const SPOTIFY_TRACK_ID = /^(?:https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?track\/|spotify:track:)?([A-Za-z\d]{22})(?:[/?#].*)?$/;

const genius = async <T>(route: string): Promise<T> => {
    const response = await fetch(`https://api.genius.com${route}`, { headers: { Authorization: `Bearer ${process.env.genius_api_key}` } });
    if (!response.ok) throw new Error(`Genius returned HTTP ${response.status}`);
    return (await response.json() as { response: T }).response;
};

// Spicy Lyrics is keyed by Spotify track ID, so find the nth search result that Genius links to Spotify
const findSpotifyTrack = async (query: string, result: number): Promise<{ id: string, title: string } | undefined> => {
    const { hits } = await genius<{ hits: { type: string, result: { id: number } }[] }>(`/search?q=${encodeURIComponent(query)}`);
    let found = 0;
    for (const hit of hits) {
        if (hit.type !== 'song') continue;
        const { song } = await genius<{ song: GeniusSong }>(`/songs/${hit.result.id}`);
        const spotify = song.media?.find(media => media.provider === 'spotify');
        const id = spotify && SPOTIFY_TRACK_ID.exec(spotify.url)?.[1];
        if (id && ++found === result) return { id, title: song.full_title };
    }
    return;
};

const fetchLyrics = async (trackId: string): Promise<SpicyLyrics | undefined> => {
    // A 503 means the lyrics are still being generated, so retry a few times
    for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await wait(attempt * 3000);
        const response = await fetch(`https://api.spicylyrics.org/v1/lyrics/${trackId}`, {
            headers: { Authorization: `Bearer ${process.env.spicylyrics_api_key}`, Accept: 'application/json' }
        });
        if (response.status === 503) continue;
        if (response.status === 404) return;
        if (!response.ok) throw new Error(`Spicy Lyrics returned HTTP ${response.status}`);
        const data = await response.json() as SpicyLyrics | { Body: SpicyLyrics };
        return 'Body' in data ? data.Body : data;
    }
    return;
};

const vocalText = (vocal: Vocal): string => vocal.Lead?.Text ?? vocal.Text
  ?? (vocal.Lead?.Syllables ?? []).map(syllable => syllable.Text + (syllable.IsPartOfWord ? '' : ' ')).join('').trim();

const toText = (lyrics: SpicyLyrics): string => (lyrics.Type === 'Static' && lyrics.Lines
    ? lyrics.Lines.map(line => line.Text)
    : (lyrics.Content ?? []).filter(vocal => vocal.Type === 'Vocal').map(vocal => vocalText(vocal))
).join('\n').trim();

export const config = {
    name: 'lyrics',
    description: 'Gets lyrics for a song',
    enabled: true,
    options: [
        {
            name: 'query',
            description: 'The song to search for, or a Spotify track link.',
            type: ApplicationCommandOptionType.String,
            required: true
        },
        {
            name: 'result',
            description: 'The result number.',
            type: ApplicationCommandOptionType.Integer,
            min_value: 1,
            required: false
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

export const execute: CommandModule['execute'] = async (_client, interaction) => {
    await interaction.deferReply();

    const query = interaction.options.getString('query', true);
    const result = interaction.options.getInteger('result') ?? 1;

    let title: string | undefined, lyrics: string | undefined;
    try {
        const linkedId = SPOTIFY_TRACK_ID.exec(query.trim())?.[1];
        const track = linkedId ? { id: linkedId, title: undefined } : await findSpotifyTrack(query, result);
        if (track) {
            title = track.title;
            const data = await fetchLyrics(track.id);
            if (data) lyrics = toText(data);
        }
    } catch (error) {
        await interaction.editReply(`No lyrics found for ${query}: ${error instanceof Error ? error.message : String(error)}`);
        return;
    }

    if (!lyrics) {
        await interaction.editReply(`No lyrics found for ${query}`);
        return;
    }

    // A message's embeds share a 6000 character limit, so each part is sent as its own message
    const [first, ...rest] = splitMessage(lyrics, { maxLength: 3700 })
        .map(part => new EmbedBuilder().setDescription(part).setColor('#F8AA2A'));
    if (title) first!.setTitle(title);

    await interaction.editReply({ embeds: [first!] });
    for (const embed of rest) await interaction.followUp({ embeds: [embed] });
};