// Worker の入口。engine を Comlink で公開する(生の postMessage は使わない)
import * as Comlink from 'comlink';
import { createDb } from '../infra/db/db';
import { registerEngineErrors } from './comlinkErrors';
import { Engine } from './engine';

registerEngineErrors();
Comlink.expose(new Engine(createDb()));
