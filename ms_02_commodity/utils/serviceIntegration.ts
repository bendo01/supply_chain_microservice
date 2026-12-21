export interface ServiceStatus {
    name: string;
    url: string;
    reachable: boolean;
    status?: number;
    error?: string;
}

const serviceUrls: Record<string, string | undefined> = {
    gateway: process.env.GATEWAY_API_URL,
    commodity: process.env.COMMODITY_API_URL,
    payment: process.env.PAYMENT_API_URL,
    retail: process.env.RETAIL_API_URL,
    distribution: process.env.DISTRIBUTION_API_URL,
    warehouse: process.env.WAREHOUSE_API_URL,
    supplier: process.env.SUPPLIER_API_URL
};

export async function probeServices(timeoutMs = 3000): Promise<ServiceStatus[]> {
    const entries = Object.entries(serviceUrls);

    return Promise.all(entries.map(async ([name, baseUrl]) => {
        const url = baseUrl || "";
        if (!url) return { name, url: "", reachable: false, error: "URL belum dikonfigurasi" };

        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            const healthPath = name === "distribution" ? "/health" : name === "warehouse" || name === "supplier" ? "/health" : name === "gateway" ? "/healthz" : "/";
            const response = await fetch(`${url.replace(/\/$/, "")}${healthPath}`, {
                signal: controller.signal,
                headers: { Accept: "application/json" }
            });
            clearTimeout(timer);
            return { name, url, reachable: response.ok, status: response.status };
        } catch (error: any) {
            return { name, url, reachable: false, error: error?.message || "Tidak dapat terhubung" };
        }
    }));
}

export async function callService(name: string, path: string, init: RequestInit = {}) {
    const baseUrl = serviceUrls[name];
    if (!baseUrl) throw new Error(`URL layanan ${name} belum dikonfigurasi`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(`${baseUrl.replace(/\/$/, "")}${path}`, {
            ...init,
            signal: controller.signal,
            headers: {
                Accept: "application/json",
                ...(init.headers || {})
            }
        });
        const text = await response.text();
        const body = text ? JSON.parse(text) : null;
        if (!response.ok) {
            const error: any = new Error(body?.message || body?.error || `Permintaan ke ${name} gagal`);
            error.status = response.status;
            error.body = body;
            throw error;
        }
        return body;
    } finally {
        clearTimeout(timer);
    }
}
