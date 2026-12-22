import type { StudyDef } from "../study";
import { hLeaves } from "./h-leaves";
import { hScreen } from "./h-screen";
import { hScroll } from "./h-scroll";
import { jCreature } from "./j-creature";
import { jStrings } from "./j-strings";
import { jVessels } from "./j-vessels";
import { oBed } from "./o-press-bed";
import { oSqueegee } from "./o-squeegee";
import { oWall } from "./o-wall";
import { rBody } from "./r-body";
import { rInk } from "./r-ink";
import { rPress } from "./r-press";

export const STUDIES: StudyDef[] = [hScroll, hLeaves, hScreen, oWall, oBed, oSqueegee, jCreature, jStrings, jVessels, rInk, rPress, rBody];
