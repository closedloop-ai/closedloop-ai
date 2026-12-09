process.env.DD_SERVICE = "api";

Reflect.deleteProperty(process.env, "DD_LOGS_DISABLED");
