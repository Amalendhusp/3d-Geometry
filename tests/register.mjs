// node --import ./tests/register.mjs --test tests/
import { register } from 'node:module';
register(new URL('./three-loader.mjs', import.meta.url).href);
