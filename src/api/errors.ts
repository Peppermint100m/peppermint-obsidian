export class PeppermintApiError extends Error {
	constructor(message: string, readonly status: number) {
		super(message);
		this.name = "PeppermintApiError";
	}
}

export class AuthError extends PeppermintApiError {
	constructor(message = "API key invalid or expired") {
		super(message, 401);
		this.name = "AuthError";
	}
}

export class RateLimitError extends PeppermintApiError {
	constructor(readonly retryAfterSeconds: number, message = "Rate limit exceeded") {
		super(message, 429);
		this.name = "RateLimitError";
	}
}

export class ServerError extends PeppermintApiError {
	constructor(status: number, message = "Peppermint server error") {
		super(message, status);
		this.name = "ServerError";
	}
}

export class NetworkError extends Error {
	constructor(message = "Network request failed") {
		super(message);
		this.name = "NetworkError";
	}
}
