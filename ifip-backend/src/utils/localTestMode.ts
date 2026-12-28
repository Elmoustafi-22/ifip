export function isLocalTestMode() {
    if (process.env.NODE_ENV !== 'development' || process.env.IFIP_LOCAL_TEST_MODE !== '1') return false;
    try {
        const uri = new URL(process.env.MONGO_URI ?? '');
        return uri.protocol === 'mongodb:' && uri.hostname === '127.0.0.1' &&
            uri.port === '27028' && uri.pathname === '/ifip_local_test' &&
            uri.searchParams.get('authSource') === 'ifip_local_test';
    } catch {
        return false;
    }
}

export function isAllowedTestRecipient(email: string) {
    return (process.env.IFIP_TEST_EMAIL_ALLOWLIST ?? '').split(',')
        .map(value => value.trim().toLowerCase()).filter(Boolean).includes(email.trim().toLowerCase());
}

export function testCloudFolder(folder: string) {
    return isLocalTestMode() && process.env.IFIP_TEST_CLOUDINARY === 'true'
        ? `ifip-local-test/${folder}` : folder;
}
