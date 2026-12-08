import { ApplicationCommandOptionType, EmbedBuilder, InteractionContextType, ApplicationIntegrationType } from 'discord.js';
import wordref, { DICTIONARIES } from 'wordref';
import type { Translation } from 'wordref';
import type { CommandConfig, CommandModule } from '../types.ts';

// WordReference uses `cz` for Czech and `gr` for Greek
const languages = {
    en: 'English',
    es: 'Spanish',
    fr: 'French',
    it: 'Italian',
    de: 'German',
    pt: 'Portuguese',
    nl: 'Dutch',
    sv: 'Swedish',
    ru: 'Russian',
    pl: 'Polish',
    ro: 'Romanian',
    cz: 'Czech',
    gr: 'Greek',
    tr: 'Turkish',
    zh: 'Chinese',
    ja: 'Japanese',
    ko: 'Korean',
    ar: 'Arabic'
};

const languageChoices = Object.entries(languages).map(([value, name]) => ({ name, value }));

const MAX_FIELDS = 10;

const formatTranslation = (translation: Translation) => {
    const lines = [
        `${translation.to}${translation.toType ? ` *${translation.toType}*` : ''}${translation.toSense ? ` ${translation.toSense}` : ''}`
    ];
    if (translation.example.from[0]) lines.push(`> ${translation.example.from[0]}`);
    if (translation.example.to[0]) lines.push(`> ${translation.example.to[0]}`);
    // Keeps 10 fields under the 6000 character embed limit
    return lines.join('\n').slice(0, 350);
};

export const config = {
    name: 'wordreference',
    description: 'Looks up a word on WordReference.',
    enabled: true,
    options: [
        {
            name: 'word',
            description: 'The word to look up.',
            type: ApplicationCommandOptionType.String,
            required: true,
            max_length: 100,
            autocomplete: true
        },
        {
            name: 'to',
            description: 'The language to translate to (defaults to French, or English if translating from another language).',
            type: ApplicationCommandOptionType.String,
            required: false,
            choices: languageChoices
        },
        {
            name: 'from',
            description: 'The language to translate from (defaults to English).',
            type: ApplicationCommandOptionType.String,
            required: false,
            choices: languageChoices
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

const getLanguagePair = (options: { getString(name: string): string | null }) => {
    const from = options.getString('from') ?? 'en';
    const to = options.getString('to') ?? (from === 'en' ? 'fr' : 'en');
    return { from, to };
};

export const autocomplete: NonNullable<CommandModule['autocomplete']> = async (_client, interaction) => {
    const query = interaction.options.getFocused().trim();
    const { from, to } = getLanguagePair(interaction.options);
    if (!query || !DICTIONARIES.has(`${from}${to}`)) return interaction.respond([]);

    // Discord drops autocomplete responses after 3 seconds
    const response = await fetch(
        `https://www.wordreference.com/2012/autocomplete/autocomplete.aspx?${new URLSearchParams({ dict: `${from}${to}`, query })}`,
        { signal: AbortSignal.timeout(2500) }
    );
    if (!response.ok) throw new Error(`WordReference autocomplete returned ${response.status}`);

    // Each line is `word\tlanguage\tpopularity\t...`, and suggestions can be in either language of the dictionary
    const body = await response.text();
    const suggestions = body
        .split('\n')
        .map(line => line.trim().split('\t'))
        .filter(([suggestion, language]) => suggestion && language === from && suggestion.length <= 100)
        .map(([suggestion]) => suggestion!);

    return interaction.respond([...new Set(suggestions)].slice(0, 25).map(suggestion => ({ name: suggestion, value: suggestion })));
};

export const execute: CommandModule['execute'] = async (_client, interaction) => {
    const word = interaction.options.getString('word', true).trim();
    const { from, to } = getLanguagePair(interaction.options);
    const fromName = languages[from as keyof typeof languages];
    const toName = languages[to as keyof typeof languages];

    if (!DICTIONARIES.has(`${from}${to}`)) return interaction.reply(`WordReference doesn't have a ${fromName} to ${toName} dictionary`);

    await interaction.deferReply();

    const result = await wordref(word, from, to, { signal: AbortSignal.timeout(10_000) }).catch((error: unknown) => {
        // WordReference serves a 404 for words it doesn't know
        if (error instanceof Error && (error.message.startsWith('No translations found') || error.message.endsWith('HTTP 404'))) return;
        throw error;
    });
    if (!result) return interaction.editReply(`Could not find any ${fromName} to ${toName} translations for "${word}"`);

    const url = `https://www.wordreference.com/${from}${to}/${encodeURIComponent(word)}`;
    const translations = result.translations.flatMap(section => section.translations).slice(0, MAX_FIELDS);

    return interaction.editReply({ embeds: [
        new EmbedBuilder()
            .setColor(0x00_4D_99)
            .setTitle(result.word.slice(0, 256))
            .setURL(url)
            .setDescription(`${fromName} → ${toName}${result.pronWR ? ` · ${result.pronWR}` : ''}`)
            .addFields(translations.map(translation => ({
                name: `${translation.from}${translation.fromType ? ` (${translation.fromType})` : ''} ${translation.fromSense}`.trim().slice(0, 150),
                value: formatTranslation(translation)
            })))
            .setTimestamp()
            .setFooter({ text: 'Powered by WordReference', iconURL: 'https://www.wordreference.com/apple-touch-icon.png' })
    ] });
};