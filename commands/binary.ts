import { ApplicationCommandOptionType, InteractionContextType, ApplicationIntegrationType, MessageFlags } from 'discord.js';
import type { APIApplicationCommandStringOption } from 'discord.js';
import type { CommandConfig, CommandModule } from '../types.ts';

const typeOption = {
    name: 'type',
    description: 'Whether the input is text or decimal numbers.',
    type: ApplicationCommandOptionType.String,
    required: true,
    choices: [
        { name: 'Text', value: 'text' },
        { name: 'Decimal', value: 'decimal' }
    ]
} satisfies APIApplicationCommandStringOption;

export const config = {
    name: 'binary',
    description: 'Encodes and decodes binary.',
    enabled: true,
    options: [
        {
            name: 'encode',
            description: 'Encodes text or decimal numbers to binary.',
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                typeOption,
                {
                    name: 'input',
                    description: 'The text, or space-separated decimal numbers, to encode.',
                    type: ApplicationCommandOptionType.String,
                    required: true
                }
            ]
        },
        {
            name: 'decode',
            description: 'Decodes binary to text or decimal numbers.',
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                typeOption,
                {
                    name: 'input',
                    description: 'The space-separated binary numbers to decode.',
                    type: ApplicationCommandOptionType.String,
                    required: true
                }
            ]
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

const convert = (mode: string, type: string, input: string): string | undefined => {
    if (mode === 'encode' && type === 'text')
        return [...input].map(char => char.codePointAt(0)!.toString(2)).join(' ');

    const words = input.trim().split(/\s+/);
    if (mode === 'encode') {
        if (words.some(word => !/^-?\d+$/.test(word))) return;
        return words.map(word => BigInt(word).toString(2)).join(' ');
    }

    if (words.some(word => !/^-?[01]+$/.test(word))) return;
    const values = words.map(word => word.startsWith('-') ? -BigInt(`0b${word.slice(1)}`) : BigInt(`0b${word}`));
    if (type === 'decimal') return values.join(' ');
    if (values.some(value => !(value >= 0n && value <= 0x10_FF_FFn))) return;
    return String.fromCodePoint(...values.map(Number));
};

export const execute: CommandModule['execute'] = async (_client, interaction) => {
    const mode = interaction.options.getSubcommand();
    const type = interaction.options.getString('type', true);
    const output = convert(mode, type, interaction.options.getString('input', true));

    if (output === undefined) {
        const expected = mode === 'decode' ? 'binary numbers' : 'whole numbers';
        return interaction.reply({ content: `The input must be space-separated ${expected}`, flags: MessageFlags.Ephemeral });
    }
    if (!output.trim())
        return interaction.reply({ content: 'The result is blank', flags: MessageFlags.Ephemeral });
    if (output.length > 2000)
        return interaction.reply({ content: 'The result is too long to send', flags: MessageFlags.Ephemeral });

    return interaction.reply({ content: output, allowedMentions: { parse: [] } });
};