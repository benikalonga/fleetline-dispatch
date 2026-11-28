import { fleetCommands } from '../domain/fleet';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...fleetCommands,
};
