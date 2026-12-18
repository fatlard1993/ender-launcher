import { useStore } from '../src/secrets';
import { memoryStore } from './secrets';

// No test keeps a secret in the keychain of the machine it runs on.
useStore(memoryStore());
