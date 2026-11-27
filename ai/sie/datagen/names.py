"""Balanced, generic Indian names and fictional building words (11-SEED §4). Never famous people or real projects."""

FIRST_NAMES = [
    # Telugu
    "Sai", "Lakshmi", "Srinivas", "Padma", "Venkat", "Sravani", "Ravi", "Haritha", "Naresh", "Swathi",
    # Kannada
    "Manjunath", "Shwetha", "Girish", "Pavithra", "Raghu", "Deepa", "Santosh", "Bhavya", "Harish", "Chaitra",
    # Tamil
    "Karthik", "Divya", "Senthil", "Revathi", "Arun", "Meena", "Vignesh", "Priyanka", "Bala", "Nandhini",
    # Malayalam
    "Anoop", "Athira", "Jithin", "Reshma", "Vishnu", "Anjali", "Sreejith", "Neethu",
    # Marathi
    "Omkar", "Sayali", "Tejas", "Ketaki", "Aniket", "Mrunal",
    # Hindi
    "Amit", "Neha", "Rahul", "Pooja", "Vikas", "Shalini", "Ankit", "Ritu", "Saurabh", "Kavita",
    # Bengali
    "Sourav", "Moumita", "Arnab", "Debolina", "Subhajit", "Tanushree",
    # Gujarati
    "Hardik", "Krupa", "Jignesh", "Hetal", "Parth", "Dhara",
    # Punjabi
    "Gurpreet", "Harleen", "Manpreet", "Simran", "Jaspreet",
    # Urdu speaking families
    "Imran", "Ayesha", "Faisal", "Sana", "Zubair", "Nazia", "Arif", "Farheen",
]

LAST_NAMES = [
    "Reddy", "Rao", "Naidu", "Chowdary", "Varma", "Goud", "Yadav",
    "Gowda", "Shetty", "Hegde", "Kamath", "Bhat", "Patil",
    "Iyer", "Subramanian", "Krishnan", "Pillai", "Raman",
    "Nair", "Menon", "Kurup", "Thomas",
    "Kulkarni", "Deshpande", "Joshi", "Pawar",
    "Sharma", "Verma", "Gupta", "Singh", "Mishra", "Agarwal",
    "Banerjee", "Chatterjee", "Das", "Ghosh",
    "Patel", "Shah", "Desai", "Mehta",
    "Gill", "Sandhu", "Dhillon",
    "Khan", "Siddiqui", "Ansari", "Qureshi",
]

BUILDING_WORDS = [
    "Sunrise", "Lakeview", "Green Park", "Sai Krupa", "Sri Venkateswara", "Palm Meadows", "Silver Oak", "Maple",
    "Lotus", "Harmony", "Sapphire", "Orchid", "Banyan", "Riverstone", "Skyline", "Coral", "Jasmine", "Amber",
    "Neelgiri", "Tulsi", "Kaveri", "Godavari", "Shanti", "Ananda",
]
BUILDING_SUFFIXES = ["Enclave", "Residency", "Apartments", "Heights", "Towers", "Homes", "Nest", "Court", "Gardens", "Villa"]

# Deny list: generic words only are used, but these strings must never appear in generated names.
DENY_LIST = ["prestige", "sobha", "brigade", "lodha", "dlf", "godrej", "my home", "aparna", "salarpuria", "mantri"]

GATED_SUFFIXES = {"Enclave", "Residency", "Towers", "Heights", "Gardens"}
