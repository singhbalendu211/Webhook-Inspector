
export function sendSuccess(res, statusCode, data, extra = {}) {
    return res.status(statusCode).json({
        success: true,
        ...extra,
        data
    });
}

export function sendError(res, statusCode, code, message, details = null) {
    return res.status(statusCode).json({
        success: false,
        error: {
            code,
            message,
            ...(details ? { details } : {})
        }
    });
}
