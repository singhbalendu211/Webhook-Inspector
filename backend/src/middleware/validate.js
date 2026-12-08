export function validateBody(schema) {
    return (req, res, next) => {
       req.body = schema.parse(req.body ?? {});
       next();
    };
}

export function validateParams(schema) {
    return (req, res, next) => {
        schema.parse(req.params);
        next();
    }
}
