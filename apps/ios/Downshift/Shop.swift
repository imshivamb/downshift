import Foundation

/// The demo shop, the same Studio Meera as the web app. Replies are drafted from these facts.
struct Product: Sendable {
    let name: String
    let keywords: [String]
    let priceInr: Int
    let stock: [String: Int]
    let fit: String
    let care: String
}

enum Shop {
    static let name = "Studio Meera"
    static let about = "a small clothing label that sells on Instagram"
    static let signOff = "Team Studio Meera"

    static let catalog: [Product] = [
        Product(
            name: "Indigo Block-Print Kurta", keywords: ["indigo", "block-print", "block print", "kurta"],
            priceInr: 1299, stock: ["S": 4, "M": 3, "L": 6, "XL": 0],
            fit: "Relaxed fit. Take your usual size.",
            care: "Natural indigo dye: a little colour release in the first 2-3 washes is normal. Hand wash cold, separately."),
        Product(
            name: "Cotton Palazzo Set", keywords: ["palazzo"],
            priceInr: 1850, stock: ["S": 2, "M": 5, "L": 3, "XL": 1],
            fit: "Elasticated waist with drawstring. Take your usual size.",
            care: "Machine wash cold on a gentle cycle with similar colours. Does not fade."),
        Product(
            name: "Mul Cotton Dupatta", keywords: ["dupatta"],
            priceInr: 499, stock: ["Free size": 12],
            fit: "Free size, 2.25 m long.", care: "Hand wash cold; do not wring."),
        Product(
            name: "Chanderi Anarkali", keywords: ["anarkali", "chanderi"],
            priceInr: 2499, stock: ["S": 1, "M": 0, "L": 2],
            fit: "Fitted bodice: if you are between sizes, size up.",
            care: "Dry clean the first time. After that, gentle hand wash cold; iron on low."),
    ]

    /// Inches: bust, waist, hip.
    static let sizeChart: [(size: String, bust: Int, waist: Int, hip: Int)] = [
        ("S", 34, 28, 37), ("M", 36, 30, 39), ("L", 38, 32, 41), ("XL", 40, 34, 43),
    ]

    static let metroCities = [
        "Mumbai", "Delhi", "New Delhi", "Gurugram", "Noida", "Bengaluru", "Bangalore", "Chennai",
        "Kolkata", "Hyderabad", "Pune", "Ahmedabad",
    ]
    static let otherCities = [
        "Jaipur", "Lucknow", "Indore", "Nagpur", "Surat", "Bhopal", "Chandigarh", "Kochi", "Patna",
    ]
    static let deliveryDays = (metro: "3-5", other: "5-7")

    static let policies = [
        "Shipping: Dispatch in 1-2 days. Free shipping over ₹1,500, otherwise ₹80. Delivery 3-5 business days to metro cities, 5-7 elsewhere.",
        "Returns: Returns within 7 days of delivery, unused with tags. Size exchanges are free. Refunds go to the original payment method 5-7 days after the returned item is inspected.",
        "Damaged items: send photos within 48 hours of delivery and the team will review and get back to you.",
        "Payment: UPI, cards, or cash on delivery (₹50 extra).",
        "Contact: Instagram DM or email. There is no phone line.",
        "Orders cannot be changed after dispatch.",
    ]

    static func inr(_ n: Int) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "en_IN")
        return "₹" + (f.string(from: NSNumber(value: n)) ?? String(n))
    }

    /// Every fact the reply may use, as plain lines.
    static var facts: String {
        var lines = catalog.map { p in
            let stock = p.stock.sorted { $0.key < $1.key }
                .map { "\($0.key) \($0.value > 0 ? "in stock" : "sold out")" }
                .joined(separator: ", ")
            return "\(p.name): \(inr(p.priceInr)). Stock: \(stock). Fit: \(p.fit) Care: \(p.care)"
        }
        lines.append(
            "Size chart (inches, bust/waist/hip): "
                + sizeChart.map { "\($0.size) \($0.bust)/\($0.waist)/\($0.hip)" }.joined(separator: "; "))
        lines.append("Metro cities: \(metroCities.joined(separator: ", ")).")
        lines.append(contentsOf: policies)
        return lines.joined(separator: "\n")
    }

    static func mentioned(in text: String) -> [Product] {
        let t = text.lowercased()
        return catalog.filter { p in p.keywords.contains { t.contains($0) } }
    }
}

enum Channel: String, Sendable { case instagram, whatsapp, email }

struct DemoMessage: Sendable {
    let customer: String
    let channel: Channel
    let text: String
}

/// A slice of the web app's demo day: easy and hard, English, Hinglish and Hindi.
let demoMessages: [DemoMessage] = [
    .init(customer: "Priya Sharma", channel: .instagram, text: "Hi! Is the indigo kurta available in M?"),
    .init(customer: "Ananya Iyer", channel: .instagram, text: "how much is the palazzo set?"),
    .init(
        customer: "Rohit Mehra", channel: .whatsapp,
        text: "Hello, I ordered the Chanderi Anarkali for my sister and it arrived with the stitching torn near the sleeve. Her engagement is on Saturday. I want a refund or a replacement before then, this is really disappointing."),
    .init(customer: "Kavya Reddy", channel: .instagram, text: "Do you do cash on delivery to Pune? And how long will delivery take?"),
    .init(customer: "Simran Kaur", channel: .instagram, text: "dupatta kitne ka hai?"),
    .init(
        customer: "Neha Gupta", channel: .email,
        text: "Hi team, I usually wear a 36 bust. Which size should I take in the Chanderi Anarkali?"),
    .init(customer: "Meghna Das", channel: .whatsapp, text: "Is the Cotton Palazzo Set machine washable?"),
    .init(customer: "Lakshmi Menon", channel: .whatsapp, text: "मुझे अनारकली का L साइज़ चाहिए। क्या कैश ऑन डिलीवरी है?"),
    .init(customer: "Isha Malhotra", channel: .instagram, text: "is XL available in indigo kurta"),
    .init(
        customer: "Anjali Menon", channel: .whatsapp,
        text: "Hi, I want the indigo kurta in L. Please send it to Flat 302, Sai Residency, Andheri East, Mumbai 400069. You can call me on 98470 55120 before delivery."),
    .init(
        customer: "Vikram Rao", channel: .instagram,
        text: "This is the worst shopping experience. Paid 2 weeks back, no delivery, no reply to my DMs. If I dont get my money back by tomorrow I am filing a consumer court complaint."),
    .init(customer: "Payal Jain", channel: .whatsapp, text: "COD hai kya?"),
    .init(customer: "Tara Sethi", channel: .instagram, text: "Which size is a 38 bust in the kurta?"),
    .init(customer: "Kunal Bhatt", channel: .instagram, text: "Do you deliver to Chennai? How many days?"),
    .init(customer: "Yamini Rao", channel: .instagram, text: "can I pay with UPI?"),
]
