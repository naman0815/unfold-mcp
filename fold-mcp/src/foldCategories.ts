// Fold's category taxonomy, captured from GET /v2/categories/search (OUTGOING, INCOMING, BOTH)
// on 2026-12-14. Public app data, not personal. Used to resolve names -> the IDs that
// PATCH /v3/users/{user}/transactions/{id} {"category":{"id","subcategory_id"}} expects.
export interface FoldCategory {
  id: string;
  name: string;
  types: string[];
  subcategories: { id: string; name: string }[];
}

export const FOLD_CATEGORIES: FoldCategory[] = [
  {
    "id": "e5f0f35e-716e-4557-a10f-fc6c18c253c4",
    "name": "Bill",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "27144ce8-dbda-4633-bc2a-5c9faf13af3e",
        "name": "Phone"
      },
      {
        "id": "7a5947eb-e849-4b15-8e16-19df2f2f7758",
        "name": "Rent"
      },
      {
        "id": "6c7cdedc-8a6b-4655-99aa-00a4fc33a8e6",
        "name": "Water"
      },
      {
        "id": "a0f13625-1148-42d3-8f0d-1b69f4f527f5",
        "name": "Electricity"
      },
      {
        "id": "40ddc143-9365-4ce8-8f1d-0118fbce7cec",
        "name": "Gas"
      },
      {
        "id": "69ece3ec-bce8-41d7-a87a-90768cfc8720",
        "name": "Internet"
      },
      {
        "id": "287a3f0e-fb83-4bc8-b1eb-5b0fc7570dbd",
        "name": "House help"
      },
      {
        "id": "7d3c3f3b-4c68-4117-9237-d32088bf0c19",
        "name": "Education"
      },
      {
        "id": "c8311fdb-8f58-47ad-add2-04c26fde93b6",
        "name": "DTH"
      },
      {
        "id": "16cbd18c-af1e-4dc4-b046-f771c994f724",
        "name": "Cook"
      },
      {
        "id": "f8c86937-b9ed-477e-84d8-6cb079965d94",
        "name": "Maintenance"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "8281a1f2-df95-4299-97cc-c93b1e0a65ee",
    "name": "Borrowed",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "9e693d8a-33e3-4838-acfa-624ee04e231b",
        "name": "Borrowed"
      }
    ]
  },
  {
    "id": "cc05e8ea-9d85-497c-ab68-e1df11bc812f",
    "name": "Business",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "c0bf9737-7c13-4df5-8106-5643c84cae0f",
        "name": "Salary"
      },
      {
        "id": "dcd02fae-a38e-460a-b033-c9128dff7e5b",
        "name": "Inventory"
      },
      {
        "id": "d5f15460-4afd-4bcc-bc96-ef76dca80392",
        "name": "Rent"
      },
      {
        "id": "f8e5375d-1fae-49f8-9252-03653d6bcdd9",
        "name": "Logistics"
      },
      {
        "id": "17638a77-6a1b-4f9f-aeda-82769d0acbce",
        "name": "Software"
      },
      {
        "id": "f50bfd31-d7b6-4040-9c28-ec88dfdc710d",
        "name": "Marketing"
      },
      {
        "id": "2f78d0fe-6f18-4dfb-9340-1c79ca48432a",
        "name": "Tax"
      },
      {
        "id": "03bc5a5c-f24d-4941-be7d-be425bd0d627",
        "name": "Insurance"
      },
      {
        "id": "62cf3cc7-681b-4a2e-9d49-e42b35010098",
        "name": "Services"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "f862dd14-ce61-4fe2-9592-fc5080bd3cc2",
    "name": "Cash Deposit",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "c873130a-0527-4aa5-8823-f91e166630f7",
        "name": "Assets"
      }
    ]
  },
  {
    "id": "7505b993-d7fc-4461-9dc9-85c027a367ae",
    "name": "Cash Withdrawal",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "7f8fb823-61ff-44b9-b5a0-4226b3ef2e10",
        "name": "Other sources"
      }
    ]
  },
  {
    "id": "f22d1ec8-5cc7-4b4e-b0d3-4193e757f52d",
    "name": "Cashback",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "83fb77dd-2934-44d9-943e-87f5f2f96f3b",
        "name": "Credit Card"
      },
      {
        "id": "ab8a8246-78e7-48a4-81f8-2d53dab7da8b",
        "name": "Amazon Pay"
      },
      {
        "id": "c728897d-da1d-4d8b-a3ae-4c88c8037080",
        "name": "Google Pay"
      },
      {
        "id": "ce3a6ac3-94ac-42fe-8b58-8b7f31f75502",
        "name": "Paytm"
      },
      {
        "id": "ae70de54-6ad7-4deb-92f5-1639282726be",
        "name": "PhonePe"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "04c5f007-8a9b-4f4d-b635-29450519943f",
    "name": "Children",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "3acf55db-48b1-4b2d-b037-52ed44fbc426",
        "name": "Nutrition"
      },
      {
        "id": "b9c238ab-985f-4e3a-b305-906eacc89776",
        "name": "Necessities"
      },
      {
        "id": "e7885c0f-10c2-41ec-b0b4-714d7786e3e1",
        "name": "Toys"
      },
      {
        "id": "4dff17ef-9d33-491e-b977-a97768319a65",
        "name": "Medical"
      },
      {
        "id": "8801b6cd-e9f1-4424-8578-950a0ad99b1f",
        "name": "Care"
      },
      {
        "id": "24540ac3-f953-48b9-bd56-b4f8125ff433",
        "name": "Tuition Fee"
      },
      {
        "id": "a0ba372a-b5bf-4067-96ef-7c80ac3a8168",
        "name": "Classes Fee"
      },
      {
        "id": "7ce21548-e7cb-4c14-a480-eaafd7ace36b",
        "name": "School Fee"
      },
      {
        "id": "326cc590-5b1c-44a3-a4e0-25f6a1a83e1d",
        "name": "College Fee"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "80b59092-aa0b-4b55-b136-4e7c8c68a31f",
    "name": "Credit Bill",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "baccc733-0636-4b0a-8f0c-f94e6899da28",
        "name": "Credit card"
      },
      {
        "id": "e6af32a1-d7dd-4246-93f0-2eb93c99b522",
        "name": "Simpl"
      },
      {
        "id": "9c1d0db2-48bb-4551-858f-6567c5c92fa3",
        "name": "Slice"
      },
      {
        "id": "2b34d326-8ee1-45e7-991e-96f2478dfcb5",
        "name": "Lazypay"
      },
      {
        "id": "ad560af1-56b1-4ad9-b574-c0aae92ee465",
        "name": "Amazon Pay"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "a4ec128f-b01f-4a86-98f2-156c8b2b6071",
    "name": "Dividends",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "47ff3801-dcf6-4437-a2f4-1b00461a1a4a",
        "name": "Dividends"
      }
    ]
  },
  {
    "id": "478baaf7-fe5d-4f96-ba96-f5e570782886",
    "name": "Donation",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "c638c82e-b9b7-46d4-b5bf-386d729801cc",
        "name": "Donation"
      }
    ]
  },
  {
    "id": "2f20c891-b2d4-4a1b-b3aa-d02c0deffb02",
    "name": "EMI",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "62bc295e-49a3-4dde-8331-a10b4967d998",
        "name": "Electronics"
      },
      {
        "id": "339d25e4-1d5d-4b3f-93ed-1d586b92b166",
        "name": "House"
      },
      {
        "id": "1ea7917d-7b27-4511-a703-82fa4e8f57fa",
        "name": "Vehicle"
      },
      {
        "id": "1682a959-c745-48a0-a28f-f441062f28d5",
        "name": "Education"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "46ab2657-0e00-40cf-af5d-5d65e4e58152",
    "name": "Earnings",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "fc660412-d298-4aa6-a34a-a07d41161764",
        "name": "Rent"
      },
      {
        "id": "599bdec3-5dde-4125-8ddc-d6d5867f4447",
        "name": "Freelance"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "6e7a92ec-2798-408e-b164-6283d63a1ca9",
    "name": "Entertainment",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "d49f5757-12b5-4c26-8bac-c73fdce7a555",
        "name": "Movies"
      },
      {
        "id": "e5d4b12e-db46-4e5e-b373-6a17502f1ac7",
        "name": "Shows"
      },
      {
        "id": "70a53631-4193-4da1-895c-2fcd25c176bf",
        "name": "Bowling"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "f26aa519-14ba-47dc-a07e-7a6ff7a8dc1f",
    "name": "Events",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "908afd88-895d-4002-bead-65d37cf6b84f",
        "name": "Party"
      },
      {
        "id": "b12c2cd1-29b4-490b-953e-2f9ac1fd9dcc",
        "name": "Spiritual"
      },
      {
        "id": "3318ce56-99a8-4d19-b1a1-55dda38a6b45",
        "name": "Wedding"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "07ef4989-6002-4fe2-98d8-c2a6429904e8",
    "name": "Fitness",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "df003c2b-dc2e-4db5-9fd2-9732cda773eb",
        "name": "Gym"
      },
      {
        "id": "9802aa90-77d4-4290-a9be-9ed2d05f6a03",
        "name": "Badminton"
      },
      {
        "id": "6212d50e-b0ce-4a3c-a870-f5cb1c0fea36",
        "name": "Football"
      },
      {
        "id": "acaa0f99-7fcd-4dbe-a1ce-e03bb0acdec8",
        "name": "Cricket"
      },
      {
        "id": "07895639-e43a-425f-ae0c-8689cc3bf512",
        "name": "Classes"
      },
      {
        "id": "c9b415c8-fdba-4b53-b7be-d6a4ae5736b1",
        "name": "Equipment"
      },
      {
        "id": "2702b1d9-4fc1-4c3c-9865-754635559dad",
        "name": "Nutrition"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "0b55293c-5b8d-48e4-91be-4312b87dd714",
    "name": "Food & Drinks",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "192607e0-bbd7-487d-89bd-c61d49da820e",
        "name": "Eating out"
      },
      {
        "id": "909fb048-95cd-43c0-8d86-42541581b248",
        "name": "Take Away"
      },
      {
        "id": "881732be-a091-406a-abf5-0777ccb51d06",
        "name": "Tea & Coffee"
      },
      {
        "id": "d8ad10a6-a204-43da-adc7-f246cf84e9e5",
        "name": "Fast Food"
      },
      {
        "id": "70645a4d-fda0-4764-9d7c-82510eead840",
        "name": "Snacks"
      },
      {
        "id": "e491efd8-3e24-4b9b-bd80-87828cb5d188",
        "name": "Swiggy"
      },
      {
        "id": "c5056fde-18ee-46c8-97f9-a3b43452f8c3",
        "name": "Zomato"
      },
      {
        "id": "42e70727-ae45-49cc-b795-9736e312193d",
        "name": "Sweet treat"
      },
      {
        "id": "2ab1e5b4-862c-4bca-8435-94229f437bab",
        "name": "Liquor"
      },
      {
        "id": "a66c1ada-e47f-4c9d-998a-32213ec6ab62",
        "name": "Beverages"
      },
      {
        "id": "c149c528-b74e-4074-9eba-65bb8d187496",
        "name": "Date"
      },
      {
        "id": "2d43a622-8d12-4c91-b68f-cb7abfa1ad72",
        "name": "Pizza"
      },
      {
        "id": "e99b3ac2-bf09-4b09-ac30-b622dd7c8d29",
        "name": "Tiffin"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "3d3a06cc-92cb-4d88-b9c9-4ce53de25c17",
    "name": "Gift",
    "types": [
      "INCOMING",
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "49d28ed8-6ad2-41a6-8357-18f6aea2ea18",
        "name": "Gift"
      }
    ]
  },
  {
    "id": "08d63a76-6e11-4467-854e-5a081fd51097",
    "name": "Groceries",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "8a9221ea-4c2e-450c-bacb-6bd278de3a7e",
        "name": "Staples"
      },
      {
        "id": "e0cf35c0-2057-4ba8-adfd-d676b6975ff4",
        "name": "Vegetables"
      },
      {
        "id": "9989c34e-7a5c-4543-81f3-cad886613821",
        "name": "Fruits"
      },
      {
        "id": "7512d1f3-4270-4aba-afc0-8d681675c384",
        "name": "Meat"
      },
      {
        "id": "da4d5c32-3c55-4155-9390-d969b00c76f0",
        "name": "Eggs"
      },
      {
        "id": "b100de4c-ca8c-4943-8ee3-d91b128b5f66",
        "name": "Bakery"
      },
      {
        "id": "d27fa943-3cc2-4b98-8e56-5d0076f165cb",
        "name": "Dairy"
      },
      {
        "id": "6d468c9e-6646-4b74-836a-4180f210dfbd",
        "name": "Zepto"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "eeec0a99-9940-4361-92f6-12852fc8a051",
    "name": "Hidden Charges",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "7cb69d65-c873-4d1e-b366-fc31b347c5ac",
        "name": "Hidden Charges"
      }
    ]
  },
  {
    "id": "0ea0e8fb-9c26-4ad1-ad79-09e6de31dafa",
    "name": "Home",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "ccf60a98-a8b5-4dea-ba9f-8307bb0f352b",
        "name": "Essentials"
      },
      {
        "id": "9efa6aa0-f565-4989-87c9-b9b1ecde43bd",
        "name": "Toiletries"
      },
      {
        "id": "c2309063-c484-4f65-8ded-98d24080ad5f",
        "name": "Decor"
      },
      {
        "id": "ac158c3d-576f-44f6-a770-2dcc22d34180",
        "name": "Cleaning"
      },
      {
        "id": "8769fd0b-764e-40c5-843d-fec7a0478ea4",
        "name": "Upkeep"
      },
      {
        "id": "3d56f396-739f-48e4-b66d-58950239b3cf",
        "name": "Painting"
      },
      {
        "id": "e280df45-b3cc-4a3a-82e4-2a03cf7ec370",
        "name": "Renovation"
      },
      {
        "id": "e3b7241f-edad-4df9-b7ed-34a278a9c3e8",
        "name": "Pest-control"
      },
      {
        "id": "d74f7d66-bee7-4b17-85a3-05f03e6c7da6",
        "name": "Construction"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "603f5dba-295d-4f2a-bf8b-9783f9c92364",
    "name": "Insurance",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "64e2c7e4-433a-43a2-9f3a-86f4ad2baee5",
        "name": "Health"
      },
      {
        "id": "caf54e68-c48b-4ec4-8d40-99d65788651d",
        "name": "Vehicle"
      },
      {
        "id": "55d8f9d8-8f2f-4750-83ad-f9a7e24203bb",
        "name": "Life"
      },
      {
        "id": "227fa06a-9824-40b0-838a-d8d70a1bfa1b",
        "name": "Electronics"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "e893b723-228f-4732-8c54-929f967e9364",
    "name": "Interest",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "91735e51-68a6-4794-b07d-3ee2c9ec963d",
        "name": "Interest"
      }
    ]
  },
  {
    "id": "54b06ae4-b19e-402e-9940-af8b2fec6a3d",
    "name": "Investment",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "0f292cf6-3939-474d-95a5-61927020c55b",
        "name": "Mutual Funds"
      },
      {
        "id": "9c3f4893-c40f-4c10-8902-139f66e87d7c",
        "name": "Stocks"
      },
      {
        "id": "520f42c8-c2b5-4a3c-ba81-0c2cd39f5c4c",
        "name": "IPO"
      },
      {
        "id": "b4ee2b03-ead6-4b4f-85ac-a1413eb4e216",
        "name": "PPF"
      },
      {
        "id": "9d3f765c-3144-48d6-8c9a-495673e904b6",
        "name": "NPS"
      },
      {
        "id": "f97f1ad6-b332-458f-9e2a-53eafab0c0f8",
        "name": "Fixed Deposit"
      },
      {
        "id": "aaadb7f0-e431-421b-b508-d2da15ead072",
        "name": "Recurring Deposit"
      },
      {
        "id": "c873130a-0527-4aa5-8823-f91e166630f7",
        "name": "Assets"
      },
      {
        "id": "acb5f78c-d523-4613-9eb1-72764414fc90",
        "name": "Crypto"
      },
      {
        "id": "85496044-6d08-4ecd-9872-40ffca43be6e",
        "name": "Gold"
      },
      {
        "id": "f4588308-75bd-4c99-b021-dd2e6d1100d8",
        "name": "SSY"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "a4303fd3-a231-44fe-aae3-47561855689e",
    "name": "Lent",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "ea9a2ac4-ed9c-4d60-beb1-71d2a8a3ddac",
        "name": "Lent"
      }
    ]
  },
  {
    "id": "2ca04e4b-45e8-4e06-8029-9b1eeb35fc44",
    "name": "Medical",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "cac5fe33-6310-4c56-b65a-0f3ce59e68ed",
        "name": "Medicines"
      },
      {
        "id": "c444e92d-ba44-4074-98fa-862a9dade6ec",
        "name": "Hospital"
      },
      {
        "id": "9a367707-7a68-4f5a-84b8-3c4a61c7f18e",
        "name": "Clinic"
      },
      {
        "id": "2c966c12-ed64-47d5-a155-86112721c50a",
        "name": "Dentist"
      },
      {
        "id": "ea50563c-5423-4a20-85a3-24411812e2fd",
        "name": "Lab test"
      },
      {
        "id": "115f3c2d-faf0-43c6-b38a-1d84a3f765d9",
        "name": "Hygiene"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "6176feae-21c5-4874-9d9a-908a257e0ede",
    "name": "Misc.",
    "types": [
      "INCOMING",
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "bfb75731-d8db-4b31-8deb-54eca1c0a6ef",
        "name": "Tip"
      },
      {
        "id": "ab9ff3b4-108d-45af-bc71-ef17db2a8578",
        "name": "Verification"
      },
      {
        "id": "4f30c72b-8164-423f-b17d-58a8e75cef3b",
        "name": "Bribe"
      },
      {
        "id": "bcc2f1e2-4da4-405e-9317-962648b3551f",
        "name": "Forex"
      },
      {
        "id": "58738578-afb1-4cd7-ab82-1a5eef7b2aa0",
        "name": "Deposit"
      },
      {
        "id": "5ae8f71e-e07e-494a-9f5a-a4a76852c901",
        "name": "Gift Card"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "f2d5dcf1-0c54-4f8d-957a-ae9b63e458f1",
    "name": "Personal",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "21f17284-2011-4e10-9d52-93b57c0fb7f7",
        "name": "Self-care"
      },
      {
        "id": "f6e13aed-be8d-4dc6-a6e2-d8920f745a30",
        "name": "Grooming"
      },
      {
        "id": "86f5724d-5e58-4874-89e1-ed342cb4eab8",
        "name": "Hobbies"
      },
      {
        "id": "d17eb5f0-efe4-4810-9235-d2625921bf1d",
        "name": "Vices"
      },
      {
        "id": "f936af11-9e7f-4fd6-a664-6b0714f1b82e",
        "name": "Therapy"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "0107b13d-a6f3-4eea-8ca7-7532e84c0eca",
    "name": "Pet Care",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "afd80790-08fd-4850-ab82-2edcfbeaf3cb",
        "name": "Food"
      },
      {
        "id": "041468ca-fdb7-4652-b59f-344841531367",
        "name": "Toys"
      },
      {
        "id": "ce3fff43-0c3b-41cc-98b3-c6964ed57f72",
        "name": "Grooming"
      },
      {
        "id": "d36d6a9b-b403-4f3d-bd96-0f804c10671a",
        "name": "Vet"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "7a2b36cc-d23b-4044-a1e1-49006df762c3",
    "name": "Pocket Money",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "13f29cfd-4f5d-4fc9-b3d2-354cad3c844a",
        "name": "Pocket Money"
      }
    ]
  },
  {
    "id": "46a9a71e-388e-418e-a13b-cc7d140f29b8",
    "name": "Redemption",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "60d8cc3b-6b5c-4357-b606-91d4e7f15b2b",
        "name": "Cash Deposit"
      }
    ]
  },
  {
    "id": "255b80bb-96c7-4254-be68-8b80dd1fc473",
    "name": "Refund",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "7852dd7c-6d26-4e11-ad1d-0c4e0fd2aa5a",
        "name": "Refund"
      }
    ]
  },
  {
    "id": "3cf94230-f5bf-4aa7-a3f0-bb0c4453413f",
    "name": "Return",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "3f7a7e48-3255-4822-a4e9-38dc12e8d1c6",
        "name": "Return"
      }
    ]
  },
  {
    "id": "b3f7d021-7853-4ebd-836c-769f3f5539f0",
    "name": "Return",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "d8bfe969-f8d5-4ded-89f9-a4b9557c5d34",
        "name": "Return"
      }
    ]
  },
  {
    "id": "cbfad38c-afc8-49d3-b689-7171767df0d6",
    "name": "Salary",
    "types": [
      "INCOMING"
    ],
    "subcategories": [
      {
        "id": "7218735f-4480-47e3-8813-938d46fbd5d0",
        "name": "Salary"
      }
    ]
  },
  {
    "id": "5a9e6ca6-1245-4b47-b0b2-6f778b98742c",
    "name": "Savings",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "785f6d1c-5f09-4a9e-bd5d-5c13134846e6",
        "name": "Savings"
      }
    ]
  },
  {
    "id": "247e3e5d-59bf-4bf8-82ff-c152569893ea",
    "name": "Self Transfer",
    "types": [
      "INCOMING",
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "9117b5d5-7d2f-4139-b6e8-feb5f7a346e7",
        "name": "Self transfer"
      }
    ]
  },
  {
    "id": "ea8d1a84-e017-4d28-8f98-9e2b0f752936",
    "name": "Services",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "ca53abff-47c7-436f-a38b-48570e121203",
        "name": "Laundry"
      },
      {
        "id": "dec0d74b-d54e-4c53-8526-29cfab76f245",
        "name": "Tailor"
      },
      {
        "id": "826f7add-efeb-47d5-9b43-4da634707993",
        "name": "Courier"
      },
      {
        "id": "2fd501c8-8963-4298-a669-92a4633d328f",
        "name": "Carpenter"
      },
      {
        "id": "6a734a62-9a40-422e-bc09-b59123419f8a",
        "name": "Plumber"
      },
      {
        "id": "f798347b-b064-446a-aa38-06cd0190cf6c",
        "name": "Mechanic"
      },
      {
        "id": "07b5afae-aaee-4fed-907b-0c4daaf4f1eb",
        "name": "Photographer"
      },
      {
        "id": "3d459f2c-8ae9-4570-948c-e831a39fe1e3",
        "name": "Driver"
      },
      {
        "id": "08f98e26-c958-4633-9023-7094e650ba90",
        "name": "Vehicle Wash"
      },
      {
        "id": "03f82d3c-c671-4b14-8746-531b01675631",
        "name": "Electrician"
      },
      {
        "id": "82981498-290c-40ee-a7ba-2305f45e87bf",
        "name": "Painting"
      },
      {
        "id": "499deada-1901-48ae-aacd-3caac3f5ef86",
        "name": "Print"
      },
      {
        "id": "508b3e7d-7f62-4cd3-9f17-4aaef004fc41",
        "name": "Xerox"
      },
      {
        "id": "aa8068da-4c30-4f7d-a8c6-d8d07e2d1097",
        "name": "Legal"
      },
      {
        "id": "47342a03-4238-4791-8393-2945b33c5b1e",
        "name": "Advisor"
      },
      {
        "id": "5242029a-68bd-4388-a606-efc962b8fd9d",
        "name": "Repair"
      },
      {
        "id": "a795b6c2-8e29-46ec-8c9f-be0fd5994e53",
        "name": "Logistics"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "6c41313d-82ed-4333-9329-ac75551e79c5",
    "name": "Shopping",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "6c01b109-8ae5-4eda-bdda-ccf95cf9c376",
        "name": "Clothes"
      },
      {
        "id": "58325158-461f-468f-bd53-7e443a298b59",
        "name": "Footwear"
      },
      {
        "id": "7171cd4a-55ac-42b2-acb1-bf848accc40a",
        "name": "Electronics"
      },
      {
        "id": "61558a80-e4a5-428c-a5c2-b6053d056fa0",
        "name": "Festival"
      },
      {
        "id": "ba31c19c-abfe-4c84-a50e-fc57066fa670",
        "name": "Luggage"
      },
      {
        "id": "44a8ac63-f6cb-46e3-a0a4-f74492ed9c34",
        "name": "Video games"
      },
      {
        "id": "681c076d-585f-495a-892b-08658d971cf6",
        "name": "Books"
      },
      {
        "id": "eadc5284-9329-4b62-b29b-7a17f2871e17",
        "name": "Plants"
      },
      {
        "id": "d45cbcc9-2b05-45af-ba6d-9b83830c1aae",
        "name": "Jewellery"
      },
      {
        "id": "2fe2b813-af57-4189-bd6d-34a91dbe7978",
        "name": "Furniture"
      },
      {
        "id": "07209b75-2aea-440b-97d6-232bae42b31e",
        "name": "Appliances"
      },
      {
        "id": "6ccbe2a2-88db-441f-96e5-83c43d5a7942",
        "name": "Utensils"
      },
      {
        "id": "024491a2-a87b-4ef3-8524-2fc53ad1d531",
        "name": "Vehicle"
      },
      {
        "id": "0a90821f-eb73-4b84-8dc7-a61254a7f44f",
        "name": "Cosmetics"
      },
      {
        "id": "2e290b50-6b4c-4a8d-baa3-8d2fdc09d973",
        "name": "Toys"
      },
      {
        "id": "ac8db053-6d53-45b7-9fa0-193bba1afe0d",
        "name": "Stationery"
      },
      {
        "id": "25481328-e1d0-47b0-8732-161d172a0073",
        "name": "Glasses"
      },
      {
        "id": "495ae07f-4c44-4b74-93b7-c1c73ee94260",
        "name": "Devotional"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "a1ff63ba-1712-4753-a558-2a051c94e709",
    "name": "Subscription",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "8a69d07e-4881-4598-93a0-81b6a8544898",
        "name": "Fold"
      },
      {
        "id": "3a368f75-77a9-4c9d-9d06-3d22865e9346",
        "name": "Software"
      },
      {
        "id": "6ce9dbb0-aced-4146-b88a-b9e0101ccfa3",
        "name": "News"
      },
      {
        "id": "c0e2b2af-522e-47c8-bc9d-14d730599a38",
        "name": "Netflix"
      },
      {
        "id": "e1504228-2c77-45ba-9455-9cec1885031f",
        "name": "Prime"
      },
      {
        "id": "3498b804-47a1-4588-9936-26ec29f0485e",
        "name": "YouTube"
      },
      {
        "id": "525875b0-fe4b-4d39-8325-148b14261c36",
        "name": "Spotify"
      },
      {
        "id": "1ac2bac3-6d2b-463e-9638-32f7e1865781",
        "name": "Google"
      },
      {
        "id": "df2ad4cb-ef51-425d-b122-d94d4aa4bd95",
        "name": "Learning"
      },
      {
        "id": "1d6683a2-0a2b-4105-93f1-142b61fc0805",
        "name": "Apple"
      },
      {
        "id": "5255e6f9-9fd6-42c0-94f3-63f76c06d7ef",
        "name": "Bumble"
      },
      {
        "id": "70a1babe-e75c-46ce-9c76-6fabc8d15423",
        "name": "JioHotstar"
      },
      {
        "id": "82fe25bf-3190-48ff-bb85-8a3135357722",
        "name": "Google Play"
      },
      {
        "id": "a1b7509d-cc7d-4435-bfa6-1f3e36df9a60",
        "name": "Xbox"
      },
      {
        "id": "8579988b-2b59-4efd-b1a6-a20a63459457",
        "name": "PlayStation"
      },
      {
        "id": "26fb8f3a-1391-49dd-9759-4e2447e5ec54",
        "name": "Disney Plus"
      },
      {
        "id": "ebf907dc-1097-4024-8b99-9cc5b3caa351",
        "name": "ZEE5"
      },
      {
        "id": "b3d119be-a346-4cf5-bdd8-452178dec9cb",
        "name": "ChatGPT"
      },
      {
        "id": "e27b0135-5a06-4b9c-8f5d-98ee17fc3d65",
        "name": "Claude"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "f48dec4d-6f58-44ae-b6df-c34dfc1d6c83",
    "name": "Support",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "3555e7d6-2937-4c20-975e-7391ebf0e806",
        "name": "Parents"
      },
      {
        "id": "e13a9156-a39c-448c-ada4-6839dec1cf55",
        "name": "Spouse"
      },
      {
        "id": "5c0609bb-a191-4c68-9da4-d9314e39a52f",
        "name": "Mom"
      },
      {
        "id": "6e8ebd70-aa18-4c9f-aebb-982ce14562ae",
        "name": "Dad"
      },
      {
        "id": "bf52633a-0879-490b-9b89-ade428437b18",
        "name": "Pocket Money"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "0c24ffa3-c870-4e49-974f-960e7d0da3ac",
    "name": "Tax",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "bd9e1210-41ef-4590-9d51-6a76704eca92",
        "name": "Income Tax"
      },
      {
        "id": "f6d452f6-92f5-4511-9713-b947f6f188d2",
        "name": "GST"
      },
      {
        "id": "496d6ada-6742-44cc-80a8-be15a6759287",
        "name": "Property Tax"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "a9c18a13-2b0a-4006-847a-83e16045870c",
    "name": "Top-up",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "9233b0d2-3251-4487-b67e-597282f0003e",
        "name": "UPI Lite"
      },
      {
        "id": "3d2e3366-cd08-4b77-b1c5-eb73cb48a475",
        "name": "Paytm"
      },
      {
        "id": "811f2a2e-95a9-4086-b6c6-1d9ecff89a26",
        "name": "Amazon"
      },
      {
        "id": "b243d6e0-957a-4291-9d93-209f06bc8c15",
        "name": "PhonePe"
      },
      {
        "id": "be5553bd-0837-4b8c-8e8b-46dc2a810908",
        "name": "Wallet"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "f181114a-e486-4860-acc5-d95822a9d73f",
    "name": "Transport",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "26f0ad1f-d1ac-4f8b-9466-72feb7f1dfb8",
        "name": "Uber"
      },
      {
        "id": "d0457937-48de-44ac-b57c-33ee84ff1de7",
        "name": "Rapido"
      },
      {
        "id": "539fa5e3-6561-4121-89d9-6f7629100ddd",
        "name": "Auto"
      },
      {
        "id": "4052dd37-3501-4b63-a64b-37f94b4e5b7e",
        "name": "Cab"
      },
      {
        "id": "301a8505-bd6e-4179-9697-3813a1d6cfda",
        "name": "Train"
      },
      {
        "id": "df17206a-9239-43fa-a4de-2df588b8eba2",
        "name": "Metro"
      },
      {
        "id": "cc626960-1d49-4252-a23c-dbdfa330c73e",
        "name": "Bus"
      },
      {
        "id": "1e7bf399-501e-44bd-979d-cda05f120abd",
        "name": "Bike"
      },
      {
        "id": "35002b64-fd2f-44ca-bf0d-f9568f4051f5",
        "name": "Fuel"
      },
      {
        "id": "e8ec7b84-7dde-47db-8b67-3883afd6eddf",
        "name": "EV Charge"
      },
      {
        "id": "cdde9e9f-74f9-4f9c-ac95-e94c0ee0766f",
        "name": "Flights"
      },
      {
        "id": "40e09bc8-4a15-4176-938d-1464b5dd4c42",
        "name": "Parking"
      },
      {
        "id": "71f96ec4-462a-4605-97fa-1b9088660488",
        "name": "FASTag"
      },
      {
        "id": "dcdf3755-1fc8-4b84-aab4-dfd27a662941",
        "name": "Tolls"
      },
      {
        "id": "6f587cdd-bf99-429f-b045-41c9a449704a",
        "name": "Lounge"
      },
      {
        "id": "29faeb90-6210-4d37-bff2-aed4f25fa3f0",
        "name": "Fine"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  },
  {
    "id": "ab7716b1-b940-4889-977d-ca86c74039fb",
    "name": "Travel",
    "types": [
      "OUTGOING"
    ],
    "subcategories": [
      {
        "id": "9647d0be-ceb9-4b9e-bde6-5b38141f0fc0",
        "name": "Activities"
      },
      {
        "id": "baaca2a7-f421-4109-9cf4-540d5c231a46",
        "name": "Camping"
      },
      {
        "id": "1bf96d5a-22d3-4688-937e-b9b6314b96f3",
        "name": "Hotel"
      },
      {
        "id": "af5e4552-0f65-4d58-a80c-c9380b8a49bc",
        "name": "Commute"
      },
      {
        "id": "fede5bf6-6e65-45d5-a0b1-aedc2aa1dd02",
        "name": "Meals"
      },
      {
        "id": "2a8b9fdd-7eda-4de8-9dce-1a0969b526c1",
        "name": "Visa fees"
      },
      {
        "id": "662b9058-6115-40a9-ad2d-491497f85e65",
        "name": "Hostel"
      },
      {
        "id": "4b5bf52c-d501-4b6c-9d4f-40529d0fa623",
        "name": "Airbnb"
      },
      {
        "id": "bea53bb3-22fc-4187-83d7-c635877c1866",
        "name": "Others"
      }
    ]
  }
];
