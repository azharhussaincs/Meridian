import { z } from "zod";

// The site's security policy forbids building code at run time. Without this, Zod tests for it and Chrome logs an error.
// main.tsx imports this first, because each form reads the setting when it is defined.
z.config({ jitless: true });
