# Quinton

A Discord bot built with [discord.js](https://discord.js.org) and run with [Bun](https://bun.sh). It only uses slash commands, and its commands can be installed to a server or to your user account.

## Commands

| Command | Description |
| --- | --- |
| `/avatar` | Sends a user's profile picture URL |
| `/binary` | Encodes and decodes binary |
| `/invite` | Sends an invite link for the bot |
| `/isittuesday` | Determines if today is Tuesday |
| `/lyrics` | Gets lyrics for a song or Spotify track link (via Spicy Lyrics) |
| `/minecraft` | Checks a Java or Bedrock server's status, ping, MOTD and players |
| `/ping` | Checks the bot's latency |
| `/purge` | Deletes the specified amount of messages |
| `/translate` | Translates text to another language using Google Translate |
| `/urbandictionary` | Searches for a term on Urban Dictionary |
| `/wordleyesterday` | Sends yesterday's Wordle answer |
| `/wordreference` | Looks up a word on WordReference |
| `/year` | Sends the year |

Slash commands are registered globally each time the bot starts.

## Setup

1. Install [Bun](https://bun.sh).
2. Clone the repository and install dependencies:

   ```sh
   git clone https://github.com/wkangg/quinton.git
   cd quinton
   bun install
   ```

3. Create a `.env` file in the project root:

   ```sh
   token=YOUR_DISCORD_BOT_TOKEN
   genius_api_key=YOUR_GENIUS_CLIENT_ACCESS_TOKEN
   spicylyrics_api_key=YOUR_SPICY_LYRICS_API_KEY
   ```

   - `token`: from the [Discord Developer Portal](https://discord.com/developers/applications)
   - `genius_api_key`: the Client Access Token from [Genius API clients](https://genius.com/api-clients), used by `/lyrics` to find a song's Spotify track
   - `spicylyrics_api_key`: from the [Spicy Lyrics developer platform](https://developers.spicylyrics.org), used by `/lyrics` to fetch the lyrics

4. Start the bot:

   ```sh
   bun run start
   ```

   To restart it automatically when it exits, use `./startbot.sh` (or `startbot.bat` on Windows).

Set `NODE_ENV=production` to hide debug logs.

## Development

```sh
bun run check     # type-check
bun run lint      # lint
bun run lint:fix  # lint and fix
```

### Adding a command

Create `commands/<name>.ts`, where the file name matches the command name. It exports a `config` (the slash command definition plus `enabled: true`) and an `execute(client, interaction)` function:

```ts
import { InteractionContextType, ApplicationIntegrationType } from 'discord.js';
import type { CommandConfig, CommandModule } from '../types.ts';

export const config = {
    name: 'hello',
    description: 'Says hello',
    enabled: true,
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

export const execute: CommandModule['execute'] = async (_client, interaction) =>
    interaction.reply({ content: 'Hello!' });
```

Event handlers go in `events/<eventName>.ts` and default-export a function that receives the client followed by the event's arguments.

## License

[MIT](https://opensource.org/licenses/MIT)
