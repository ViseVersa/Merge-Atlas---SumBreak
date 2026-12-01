import type { LevelKind } from '../campaign/types';
import { RuleKey, WORLDS, rulesInPlay } from '../campaign/worlds';
import type { LevelDef } from '../engine/engine';

/**
 * Teaching follows the player, not the level.
 *
 * The worlds can be played in any order, so nothing here asks "which level is
 * this?" on its own. It asks what this player has already been shown.
 * Kept free of React so the rules can be tested directly.
 */

/** What the save knows about the player, as far as teaching goes. */
export interface Learner {
  firstClears: number;
  seenWorlds: number[];
  seenRules: RuleKey[];
}

export interface BoardInfo {
  kind: LevelKind;
  cleared: boolean;
  def: LevelDef;
  /** 0-based world index of the level being played. */
  world: number;
}

/**
 * Guided moves (a solver move drawn on the board) are always on for the three
 * tutorial levels, and for the first board of anyone who has never cleared one,
 * whichever world that board is in.
 */
export function isGuided(learner: Learner, board: BoardInfo): boolean {
  if (board.cleared) return false;
  return board.kind === 'tutorial' || learner.firstClears === 0;
}

/** A newcomer who started somewhere other than the tutorial: gets the how-to box and the basics line. */
export function isNovice(learner: Learner, board: BoardInfo): boolean {
  return !board.cleared && board.kind !== 'tutorial' && learner.firstClears === 0;
}

export interface Intro {
  /** First board opened in this world: show the world and its rule. */
  firstVisit: boolean;
  /** Rules on this board the player has not met anywhere, other than the one the world card itself explains. */
  newRules: RuleKey[];
  novice: boolean;
}

/** What the card that opens a board has to cover. Tutorial levels teach through their guided text instead. */
export function introFor(learner: Learner, board: BoardInfo): Intro {
  const firstVisit = !learner.seenWorlds.includes(board.world);
  const own = WORLDS[board.world].rule;
  const quiet = board.cleared || board.kind === 'tutorial';
  const newRules = quiet
    ? []
    : rulesInPlay(board.def).filter((k) => !learner.seenRules.includes(k) && !(firstVisit && k === own));
  return { firstVisit, newRules, novice: isNovice(learner, board) };
}

export const introNeeded = (intro: Intro): boolean => intro.firstVisit || intro.newRules.length > 0;
